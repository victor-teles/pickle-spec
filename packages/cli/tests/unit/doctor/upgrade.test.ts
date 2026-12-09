import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  detectCliInstallation,
  globalPackageManager,
  runUpgradeCommand,
  type UpgradeDependencies,
} from '../../../src/doctor/upgrade'

const directories: string[] = []
const sourceCheckout = '/work/pickle-spec/packages/cli'

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pickle-upgrade-'))
  directories.push(directory)
  return directory
}

function manifest(dependencies: Record<string, Record<string, string>>) {
  return JSON.stringify({ name: 'app', ...dependencies })
}

describe('detectCliInstallation', () => {
  test('finds the declaring package.json above the working directory and its lockfile', async () => {
    const root = await tempDirectory()
    await Bun.write(
      join(root, 'package.json'),
      manifest({ devDependencies: { '@pickle-spec/cli': '^1.0.0' } }),
    )
    await Bun.write(join(root, 'pnpm-lock.yaml'), '')
    const cwd = join(root, 'e2e')
    await mkdir(cwd)

    expect(
      await detectCliInstallation({ cwd, cliDirectory: sourceCheckout }),
    ).toEqual({
      kind: 'project',
      scope: 'dev',
      packageManager: 'pnpm',
      directory: root,
    })
  })

  test('uses a workspace root lockfile and a production dependency', async () => {
    const root = await tempDirectory()
    await Bun.write(join(root, 'bun.lock'), '')
    const app = join(root, 'apps', 'web')
    await Bun.write(
      join(app, 'package.json'),
      manifest({ dependencies: { '@pickle-spec/cli': '1.0.2' } }),
    )

    expect(
      await detectCliInstallation({ cwd: app, cliDirectory: sourceCheckout }),
    ).toMatchObject({ kind: 'project', scope: 'prod', packageManager: 'bun' })
  })

  test('falls back to npm without a lockfile, and skips package.json files that do not declare the CLI', async () => {
    const root = await tempDirectory()
    await Bun.write(
      join(root, 'package.json'),
      manifest({ devDependencies: { '@pickle-spec/cli': '^1.0.0' } }),
    )
    const nested = join(root, 'tools')
    await Bun.write(
      join(nested, 'package.json'),
      manifest({ dependencies: { zod: '4' } }),
    )

    expect(
      await detectCliInstallation({
        cwd: nested,
        cliDirectory: sourceCheckout,
      }),
    ).toEqual({
      kind: 'project',
      scope: 'dev',
      packageManager: 'npm',
      directory: root,
    })
  })

  test('recognizes global installs by the CLI path, and nothing else', async () => {
    const cases: Array<[string, string | undefined]> = [
      ['/Users/me/.bun/install/global/node_modules/@pickle-spec/cli', 'bun'],
      ['/Users/me/Library/pnpm/global/5/node_modules/@pickle-spec/cli', 'pnpm'],
      ['/Users/me/.config/yarn/global/node_modules/@pickle-spec/cli', 'yarn'],
      ['/usr/local/lib/node_modules/@pickle-spec/cli', 'npm'],
      [
        'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@pickle-spec\\cli',
        'npm',
      ],
      ['/work/app/node_modules/@pickle-spec/cli', undefined],
      [sourceCheckout, undefined],
    ]
    for (const [path, packageManager] of cases) {
      expect(globalPackageManager(path)).toBe(packageManager)
    }
    const cwd = await tempDirectory()
    expect(
      await detectCliInstallation({
        cwd,
        cliDirectory: '/usr/local/lib/node_modules/@pickle-spec/cli',
      }),
    ).toEqual({ kind: 'global', packageManager: 'npm' })
  })
})

function fakeDependencies(
  cwd: string,
  cliDirectory = sourceCheckout,
  exitCode = 0,
) {
  const lines: string[] = []
  const errors: string[] = []
  const runs: Array<{ command: readonly string[]; cwd: string }> = []
  const value: UpgradeDependencies = {
    cwd,
    cliDirectory,
    version: '1.0.2',
    report: (line) => lines.push(line),
    reportError: (line) => errors.push(line),
    async run(command, commandCwd) {
      runs.push({ command, cwd: commandCwd })
      return exitCode
    },
  }
  return { value, lines, errors, runs }
}

describe('runUpgradeCommand', () => {
  test('prints the global command without running it', async () => {
    const cwd = await tempDirectory()
    const fake = fakeDependencies(
      cwd,
      '/Users/me/.bun/install/global/node_modules/@pickle-spec/cli',
    )

    expect(await runUpgradeCommand({ run: false }, fake.value)).toBe(0)

    expect(fake.runs).toEqual([])
    expect(fake.lines).toContain(
      'Pickle Spec CLI 1.0.2 is installed globally with bun.',
    )
    expect(fake.lines).toContain('  bun add --global @pickle-spec/cli@latest')
  })

  test('reports a failing package manager with exit 1', async () => {
    const cwd = await tempDirectory()
    await Bun.write(
      join(cwd, 'package.json'),
      manifest({ devDependencies: { '@pickle-spec/cli': '^1.0.0' } }),
    )
    const fake = fakeDependencies(cwd, sourceCheckout, 7)

    expect(await runUpgradeCommand({ run: true }, fake.value)).toBe(1)

    expect(fake.runs).toEqual([
      {
        command: ['npm', 'install', '--save-dev', '@pickle-spec/cli@latest'],
        cwd,
      },
    ])
    expect(fake.errors).toEqual([
      'ERROR npm exited with code 7; the CLI was not upgraded.',
    ])
  })

  test('prints guidance for an unknown install and refuses to run', async () => {
    const cwd = await tempDirectory()
    const fake = fakeDependencies(cwd)

    expect(await runUpgradeCommand({ run: false }, fake.value)).toBe(0)
    expect(fake.lines.join('\n')).toContain(
      'npm install --save-dev @pickle-spec/cli@latest',
    )
    await expect(runUpgradeCommand({ run: true }, fake.value)).rejects.toThrow(
      'pickle upgrade --run cannot continue.',
    )
    expect(fake.runs).toEqual([])
  })
})
