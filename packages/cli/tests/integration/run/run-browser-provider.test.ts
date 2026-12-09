import packageManifest from '../../../package.json'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const tokenCanary = 'grid-token-canary-5d1e'
const chromiumPath = (() => {
  const path = process.env.PICKLE_TEST_CHROMIUM ?? chromium.executablePath()
  return existsSync(path) ? path : undefined
})()

/**
 * A provider that starts Chromium with remote debugging, like a cloud
 * vendor, and puts its session token in the CDP URL.
 */
const extensions = `
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function startChromium() {
  const profile = await mkdtemp(join(tmpdir(), 'pickle-provider-chromium-'))
  const browser = Bun.spawn([
    process.env.PICKLE_TEST_CHROMIUM,
    '--headless',
    '--enable-features=WebMCPTesting,DevToolsWebMCPSupport',
    '--window-size=1280,800',
    '--use-mock-keychain',
    '--password-store=basic',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--enable-unsafe-extension-debugging',
    '--remote-allow-origins=*',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    'about:blank',
  ], { stdout: 'ignore', stderr: 'pipe' })
  const reader = browser.stderr.getReader()
  let output = ''
  for (;;) {
    const match = /DevTools listening on (ws:\\/\\/\\S+)/.exec(output)
    if (match) {
      void (async () => { while (!(await reader.read()).done) {} })().catch(() => {})
      return {
        webSocketUrl: match[1],
        async close() {
          browser.kill()
          await browser.exited
          await rm(profile, { recursive: true, force: true })
        },
      }
    }
    const { value, done } = await reader.read()
    if (done) throw new Error('Chromium exited before listening')
    output += new TextDecoder().decode(value)
  }
}

export default {
  browserProviders: {
    'local-grid': {
      credentials: ['LOCAL_GRID_TOKEN'],
      async check({ options }) {
        return 'grid ' + options.region + ' is reachable'
      },
      async connect({ credentials }) {
        const started = await startChromium()
        await writeFile('provider-connected.txt', 'yes')
        return {
          cdpUrl: started.webSocketUrl + '?token=' + credentials.LOCAL_GRID_TOKEN,
          async close() {
            await started.close()
            await writeFile('provider-released.txt', 'yes')
          },
        }
      },
    },
  },
}
`

let workspace: string
let pickleCommand: string
let server: ReturnType<typeof Bun.serve>

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-run-provider-'))
  const packageDirectory = resolve(import.meta.dir, '../../..')
  pickleCommand = join(workspace, 'node_modules', '.bin', 'pickle')
  await mkdir(join(workspace, 'node_modules', '.bin'), { recursive: true })
  await symlink(
    resolve(packageDirectory, packageManifest.bin.pickle),
    pickleCommand,
  )
  server = Bun.serve({
    port: 0,
    fetch: () =>
      new Response('<!doctype html><title>Grid home</title><h1>Home</h1>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  })
})

afterAll(async () => {
  await server?.stop(true)
  await rm(workspace, { recursive: true, force: true })
})

async function createProject(name: string, provider: string) {
  const project = join(workspace, name)
  await mkdir(join(project, 'features'), { recursive: true })
  await Bun.write(
    join(project, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfiles: {
        grid: {
          adapter: 'web',
          web: {
            baseUrl: server.url.toString(),
            browser: {
              provider,
              providerOptions: { region: 'eu' },
              modelApiKey: 'model-key-not-used',
            },
          },
        },
      },
    }),
  )
  await Bun.write(join(project, 'pickle.extensions.ts'), extensions)
  await Bun.write(
    join(project, 'features/home.feature'),
    `@pickle:id:specgridaaaaaaaa @pickle:state:active
Feature: Home
  @pickle:id:scngridbbbbbbbb
  Scenario: Open home
    Given I am on "/"
`,
  )
  return project
}

async function pickle(project: string, ...args: string[]) {
  const result = Bun.spawn({
    cmd: [pickleCommand, ...args],
    cwd: project,
    env: {
      ...Bun.env,
      CI: 'true',
      NO_COLOR: '1',
      PICKLE_CACHE_ROOT: join(workspace, 'cache'),
      PICKLE_HOME: join(workspace, 'home'),
      PICKLE_TEST_CHROMIUM: chromiumPath ?? '',
      LOCAL_GRID_TOKEN: tokenCanary,
    },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 90_000,
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(result.stdout).text(),
    new Response(result.stderr).text(),
    result.exited,
  ])
  return { exitCode, stdout, stderr }
}

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

test('an unknown browser provider is a configuration error that names the available providers', async () => {
  const project = await createProject('unknown', 'missing-grid')

  const run = await pickle(project, 'run')

  expect(run.exitCode).toBe(2)
  expect(run.stderr).toContain(
    'web.browser.provider "missing-grid" is not available. Available providers: local, cdp, browserbase, local-grid.',
  )
  expect(await Bun.file(join(project, 'provider-connected.txt')).exists()).toBe(
    false,
  )
})

test('pickle doctor lists the provider of each profile and runs its readiness check', async () => {
  const project = await createProject('doctor', 'local-grid')

  const doctor = await pickle(project, 'doctor', '--verbose')

  expect(doctor.stdout).toContain('Browser provider [profile: grid]')
  expect(doctor.stdout).toContain(
    'Browser provider "local-grid": grid eu is reachable',
  )
  expect(doctor.stdout).not.toContain(tokenCanary)
  expect(await Bun.file(join(project, 'provider-connected.txt')).exists()).toBe(
    false,
  )
})

describe.skipIf(chromiumPath === undefined)(
  'a browser provider from pickle.extensions.ts in Chromium',
  () => {
    test('runs a Scenario in the provider browser and records no session token', async () => {
      const project = await createProject('run', 'local-grid')

      const run = await pickle(project, 'run')

      expect(run.stderr).not.toContain(tokenCanary)
      expect(run.exitCode, run.stdout + run.stderr).toBe(0)
      expect(
        await Bun.file(join(project, 'provider-connected.txt')).exists(),
      ).toBe(true)
      expect(
        await Bun.file(join(project, 'provider-released.txt')).exists(),
      ).toBe(true)
      const recorded = await filesUnder(join(workspace, 'home'))
      expect(recorded.length).toBeGreaterThan(0)
      for (const file of recorded) {
        expect(await Bun.file(file).text(), file).not.toContain(tokenCanary)
      }
      expect(run.stdout).not.toContain(tokenCanary)
    }, 120_000)
  },
)
