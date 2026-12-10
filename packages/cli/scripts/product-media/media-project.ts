import { cp, mkdir, rm, symlink } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import packageManifest from '../../package.json'
import { collectStream } from '../../tests/e2e/support/studio-browser-fixture'
import { fixtureSwitches } from './fixture-adapter'

const packageDirectory = resolve(import.meta.dir, '../..')
const repositoryRoot = resolve(packageDirectory, '../..')
const exampleFeatures = join(repositoryRoot, 'apps/example/features')
const fixtureAdapterModule = join(import.meta.dir, 'fixture-adapter.ts')

/** Studio shows the project folder name in its header. */
const projectName = 'storefront'

export type MediaProject = {
  root: string
  cacheRoot: string
  stateDirectory: string
  evidencePath: string
  /** Absolute paths that must never appear in captured media. */
  privatePaths: string[]
  pickle(args: string[]): Promise<CliResult>
  startStudio(): Promise<StudioProcess>
  setPaymentFixed(fixed: boolean): Promise<void>
  hold(): Promise<void>
  waitUntilHeld(timeoutMs: number): Promise<void>
  release(): Promise<void>
}

export type CliResult = { exitCode: number; output: string }

export type StudioProcess = { url: string; stop(): Promise<void> }

/**
 * Builds an isolated copy of the `apps/example` Specifications wired to the
 * scripted fixture adapter. Nothing is written to the repository, and the child
 * environment carries no model keys or user configuration.
 */
export async function createMediaProject(
  workspace: string,
  stepDelayMs: number,
): Promise<MediaProject> {
  const root = join(workspace, projectName)
  const stateDirectory = join(workspace, 'fixture-state')
  const pickleHome = join(workspace, 'pickle-home')
  const evidencePath = join(root, 'evidence', 'checkout-overview.png')
  const cacheRoot = join(workspace, 'execution-cache')
  const pickleCommand = join(root, 'node_modules', '.bin', 'pickle')
  await mkdir(join(root, 'node_modules', '.bin'), { recursive: true })
  await mkdir(join(root, 'evidence'), { recursive: true })
  await mkdir(stateDirectory, { recursive: true })
  await mkdir(pickleHome, { recursive: true })
  await cp(exampleFeatures, join(root, 'features'), { recursive: true })
  await symlink(
    resolve(packageDirectory, packageManifest.bin.pickle),
    pickleCommand,
  )
  await Bun.write(
    join(root, 'pickle.config.ts'),
    `export default ${JSON.stringify(
      {
        schemaVersion: 1,
        specifications: 'features/**/*.feature',
        applicationRevision: 'storefront-demo',
        executionTargetProfiles: { demo: { adapter: 'custom' } },
        concurrency: 1,
      },
      undefined,
      2,
    )}\n`,
  )
  await Bun.write(
    join(root, 'pickle.extensions.ts'),
    `import { createProductMediaExtensions } from ${JSON.stringify(fixtureAdapterModule)}

export default createProductMediaExtensions(${JSON.stringify({
      stateDirectory,
      evidencePath,
      stepDelayMs,
    })})
`,
  )
  const env = {
    PATH: Bun.env.PATH ?? '/usr/bin:/bin',
    HOME: pickleHome,
    PICKLE_HOME: pickleHome,
    PICKLE_CACHE_ROOT: cacheRoot,
    NO_COLOR: '1',
    TZ: 'UTC',
  }
  const switchPath = (name: string) => join(stateDirectory, name)

  return {
    root,
    cacheRoot,
    stateDirectory,
    evidencePath,
    privatePaths: [
      workspace,
      repositoryRoot,
      Bun.env.HOME ?? '',
      userInfo().username,
    ].filter(Boolean),
    async pickle(args) {
      const child = Bun.spawn({
        cmd: [pickleCommand, ...args],
        cwd: root,
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      return { exitCode, output: stdout + stderr }
    },
    async startStudio() {
      const child = Bun.spawn({
        cmd: [pickleCommand, 'studio', '--no-open'],
        cwd: root,
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const stdout = collectStream(child.stdout)
      const stderr = collectStream(child.stderr)
      try {
        const url = await stdout.waitFor(
          /Studio (http:\/\/127\.0\.0\.1:\d+\S*)/,
          45_000,
        )
        return {
          url,
          async stop() {
            child.kill()
            await child.exited
          },
        }
      } catch (error) {
        child.kill()
        throw new Error(`Studio did not start.\n${stderr.text()}`, {
          cause: error,
        })
      }
    },
    async setPaymentFixed(fixed) {
      const path = switchPath(fixtureSwitches.paymentFixed)
      if (fixed) await Bun.write(path, 'fixed')
      else await rm(path, { force: true })
    },
    async hold() {
      await rm(switchPath(fixtureSwitches.reached), { force: true })
      await Bun.write(switchPath(fixtureSwitches.hold), 'hold')
    },
    async waitUntilHeld(timeoutMs) {
      const reached = Bun.file(switchPath(fixtureSwitches.reached))
      const deadline = Date.now() + timeoutMs
      while (!(await reached.exists())) {
        if (Date.now() > deadline) {
          throw new Error('The fixture run never reached its pause point')
        }
        await Bun.sleep(25)
      }
    },
    async release() {
      await rm(switchPath(fixtureSwitches.hold), { force: true })
    },
  }
}

/** Replaces temporary absolute paths so terminal output can be published. */
export function publishableOutput(
  output: string,
  project: MediaProject,
): string {
  return output.replaceAll(project.root, `~/${projectName}`)
}
