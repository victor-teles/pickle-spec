import { dirname, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import cliPackage from '../../package.json' with { type: 'json' }
import type { UpgradeCommandInput } from '../command-inputs'
import {
  cliPackageName,
  type InstallScope,
  installArguments,
  lockfilePackageManager,
  type PackageManager,
  upgradeNotesUrl,
} from './version-check'

/** How the running CLI was installed, as far as files on disk tell. */
export type CliInstallation =
  | {
      kind: 'project'
      scope: Exclude<InstallScope, 'global'>
      packageManager: PackageManager
      /** The directory of the `package.json` that declares the CLI. */
      directory: string
    }
  | { kind: 'global'; packageManager: PackageManager }
  | { kind: 'unknown' }

const manifestSchema = z.object({
  dependencies: z.record(z.string(), z.unknown()).optional(),
  devDependencies: z.record(z.string(), z.unknown()).optional(),
})

function ancestors(directory: string): string[] {
  const directories = [resolve(directory)]
  for (;;) {
    const current = directories.at(-1) ?? directory
    const parent = dirname(current)
    if (parent === current) return directories
    directories.push(parent)
  }
}

async function declaredScope(
  directory: string,
): Promise<Exclude<InstallScope, 'global'> | undefined> {
  const file = Bun.file(join(directory, 'package.json'))
  if (!(await file.exists())) return undefined
  let manifest: z.infer<typeof manifestSchema>
  try {
    manifest = manifestSchema.parse(await file.json())
  } catch {
    return undefined
  }
  if (manifest.devDependencies?.[cliPackageName] !== undefined) return 'dev'
  if (manifest.dependencies?.[cliPackageName] !== undefined) return 'prod'
  return undefined
}

/** The nearest lockfile at or above `directory`; npm when there is none. */
async function nearestPackageManager(
  directory: string,
): Promise<PackageManager> {
  for (const candidate of ancestors(directory)) {
    const packageManager = await lockfilePackageManager(candidate)
    if (packageManager) return packageManager
  }
  return 'npm'
}

const globalInstallPatterns = [
  ['/.bun/install/global/node_modules/', 'bun'],
  ['/pnpm/global/', 'pnpm'],
  ['/yarn/global/node_modules/', 'yarn'],
  ['/lib/node_modules/', 'npm'],
  ['/npm/node_modules/', 'npm'],
] as const satisfies readonly (readonly [string, PackageManager])[]

/** The global package manager whose install directory holds the CLI. */
export function globalPackageManager(
  cliDirectory: string,
): PackageManager | undefined {
  const path = `${cliDirectory.replaceAll('\\', '/')}/`
  if (!path.includes(`/node_modules/${cliPackageName}/`)) return undefined
  return globalInstallPatterns.find(([pattern]) => path.includes(pattern))?.[1]
}

/**
 * A project install wins: the nearest `package.json` at or above `cwd` that
 * declares the CLI, with the package manager of the nearest lockfile. Else
 * the running CLI's own path may show a global install.
 */
export async function detectCliInstallation(input: {
  cwd: string
  cliDirectory: string
}): Promise<CliInstallation> {
  for (const directory of ancestors(input.cwd)) {
    const scope = await declaredScope(directory)
    if (scope) {
      return {
        kind: 'project',
        scope,
        packageManager: await nearestPackageManager(directory),
        directory,
      }
    }
  }
  const packageManager = globalPackageManager(input.cliDirectory)
  return packageManager
    ? { kind: 'global', packageManager }
    : { kind: 'unknown' }
}

export interface UpgradeDependencies {
  cwd: string
  cliDirectory: string
  version: string
  report(line: string): void
  reportError(line: string): void
  /** Runs the package manager; resolves to its exit code. */
  run(command: readonly string[], cwd: string): Promise<number>
}

const defaultDependencies: UpgradeDependencies = {
  cwd: process.cwd(),
  cliDirectory: resolve(import.meta.dir, '../..'),
  version: cliPackage.version,
  report: console.log,
  reportError: console.error,
  async run(command, cwd) {
    const child = Bun.spawn({
      cmd: [...command],
      cwd,
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
    })
    return child.exited
  },
}

const releaseVersion = 'latest'

function installationLine(
  installation: Exclude<CliInstallation, { kind: 'unknown' }>,
  dependencies: UpgradeDependencies,
): string {
  const current = `Pickle Spec CLI ${dependencies.version}`
  if (installation.kind === 'global') {
    return `${current} is installed globally with ${installation.packageManager}.`
  }
  const manifest =
    relative(dependencies.cwd, join(installation.directory, 'package.json')) ||
    'package.json'
  const dependency =
    installation.scope === 'dev' ? 'a dev dependency' : 'a dependency'
  return `${current} is ${dependency} in ${manifest} (${installation.packageManager}).`
}

/**
 * Prints the command that upgrades the CLI to the latest release, or runs it
 * with `--run`. It reads only local files and makes no network request.
 */
export async function runUpgradeCommand(
  input: UpgradeCommandInput,
  dependencies: UpgradeDependencies = defaultDependencies,
): Promise<number> {
  const installation = await detectCliInstallation(dependencies)
  if (installation.kind === 'unknown') {
    const example = installArguments('npm', 'dev', releaseVersion).join(' ')
    const guidance =
      `Pickle Spec CLI ${dependencies.version} is not declared in a package.json in this directory or above, ` +
      `and ${dependencies.cliDirectory} is not a known global install. ` +
      `Upgrade it with the package manager that installed it, for example: ${example}`
    if (input.run)
      throw new Error(`pickle upgrade --run cannot continue. ${guidance}`)
    dependencies.report(guidance)
    return 0
  }
  const command = installArguments(
    installation.packageManager,
    installation.kind === 'global' ? 'global' : installation.scope,
    releaseVersion,
  )
  const commandCwd =
    installation.kind === 'project' ? installation.directory : dependencies.cwd
  dependencies.report(installationLine(installation, dependencies))
  if (!input.run) {
    dependencies.report('Upgrade it with:')
    dependencies.report(`  ${command.join(' ')}`)
    dependencies.report(
      `Run pickle upgrade --run to run this command. Read the Upgrading section of each newer release first: ${upgradeNotesUrl}`,
    )
    return 0
  }
  dependencies.report(`Running: ${command.join(' ')}`)
  const exitCode = await dependencies.run(command, commandCwd)
  if (exitCode !== 0) {
    dependencies.reportError(
      `ERROR ${installation.packageManager} exited with code ${exitCode}; the CLI was not upgraded.`,
    )
    return 1
  }
  dependencies.report(
    `Upgraded ${cliPackageName}. Read the Upgrading section of each newer release: ${upgradeNotesUrl}`,
  )
  return 0
}
