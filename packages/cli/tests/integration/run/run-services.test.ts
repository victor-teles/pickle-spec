import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type {
  ProjectHooks,
  ServiceConfig,
} from '../../../src/configuration/services-config'
import { requiredValue } from '../../../src/required-value'
import {
  fileContains,
  filesUnder,
  pickleCliPath,
  reporterResults,
} from '../sessions/session-fixture'

const canary = `canary-service-token-${crypto.randomUUID()}`
let workspace: string
let pickleHome: string
let keychain: string

// Launching a browser fails the run: these Scenarios only use API steps.
const extensions = `
export default {
  webAutomationFactory: {
    async launch() {
      throw new Error('Scenarios in this test must not launch a browser')
    },
  },
}
`

// Writes the SHA-256 of an environment variable, proving which value arrived.
const digestScript = `
const [name, file] = process.argv.slice(2)
await Bun.write(file, new Bun.CryptoHasher('sha256').update(process.env[name] ?? '').digest('hex'))
`

// A stand-in mail catcher: it prints its token and writes its pid.
const mailService = `
console.log('token=' + process.env.MAIL_TOKEN)
await Bun.write('mail-token.sha256', new Bun.CryptoHasher('sha256').update(process.env.MAIL_TOKEN ?? '').digest('hex'))
await Bun.write(process.env.PID_FILE, String(process.pid))
Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.MAIL_PORT), fetch: () => new Response('mail') })
`

// The application reports the mail URL it received through the environment.
const app = `
Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.APP_PORT),
  fetch: () => Response.json({ mailUrl: process.env.MAIL_URL ?? null }),
})
`

const mailFeature = `@mail
Feature: Mail
  Scenario: Reads the mail URL
    When I send a GET request to "/config"
    Then the response JSON at "mailUrl" is "{MAIL_URL}"

  @broken
  Scenario: Fails on purpose
    When I send a GET request to "/config"
    Then the response status is 500
`

const otherFeature = `Feature: Other
  Scenario: Untagged
    When I send a GET request to "/config"
    Then the response status is 200
`

function log(line: string) {
  return { command: `echo "${line}" >> hooks.log` }
}

const hooks: ProjectHooks = {
  beforeFeature: [log('beforeFeature $PICKLE_FEATURE_NAME')],
  beforeScenario: [
    log('beforeScenario $PICKLE_SCENARIO_NAME #$PICKLE_ATTEMPT $MAIL_URL'),
    { ...log('seed $PICKLE_SCENARIO_NAME'), tags: '@mail' },
  ],
  afterScenario: [
    log('afterScenario $PICKLE_SCENARIO_NAME $PICKLE_SCENARIO_STATE'),
    {
      command:
        'bun digest.ts TEARDOWN_TOKEN hook-token.sha256; echo "teardown token=$TEARDOWN_TOKEN"; exit 4',
      tags: '@broken',
      env: { TEARDOWN_TOKEN: '<secret:SERVICE_TOKEN>' },
    },
  ],
  afterFeature: [log('afterFeature $PICKLE_FEATURE_NAME')],
}

async function freePort(): Promise<number> {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response(),
  })
  const port = requiredValue(server.port)
  await server.stop(true)
  return port
}

interface ProjectSettings {
  services?: Record<string, ServiceConfig>
  hooks?: ProjectHooks
}

interface ServiceProject {
  root: string
  mailUrl: string
}

async function createProject(
  name: string,
  configure: (ports: { mail: number; app: number }) => ProjectSettings,
): Promise<ServiceProject> {
  const root = join(workspace, name)
  const ports = { mail: await freePort(), app: await freePort() }
  const mailUrl = `http://127.0.0.1:${ports.mail}`
  await mkdir(join(root, 'features'), { recursive: true })
  await Bun.write(join(root, 'mail.ts'), mailService)
  await Bun.write(join(root, 'digest.ts'), digestScript)
  await Bun.write(join(root, 'app.ts'), app)
  await Bun.write(join(root, 'pickle.extensions.ts'), extensions)
  await Bun.write(
    join(root, 'features/a-mail.feature'),
    mailFeature.replace('{MAIL_URL}', mailUrl),
  )
  await Bun.write(join(root, 'features/b-other.feature'), otherFeature)
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      secrets: { SERVICE_TOKEN: { keychain: 'SERVICE_TOKEN' } },
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: { baseUrl: `http://127.0.0.1:${ports.app}` },
        },
      },
      server: {
        command: `APP_PORT=${ports.app} bun app.ts`,
        url: `http://127.0.0.1:${ports.app}`,
        startupTimeoutMs: 10_000,
        pollIntervalMs: 50,
      },
      ...configure(ports),
    }),
  )
  return { root, mailUrl }
}

function mailServiceConfig(
  ports: { mail: number },
  extra: Partial<ServiceConfig> = {},
) {
  return {
    mail: {
      command: 'bun mail.ts',
      port: ports.mail,
      env: {
        MAIL_PORT: String(ports.mail),
        MAIL_TOKEN: '<secret:SERVICE_TOKEN>',
        PID_FILE: 'mail.pid',
      },
      startupTimeoutMs: 10_000,
      pollIntervalMs: 50,
      exports: { MAIL_URL: 'http://127.0.0.1:{port}' },
      ...extra,
    },
  }
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-run-services-'))
  pickleHome = join(workspace, 'home')
  keychain = join(workspace, 'keychain')
  await mkdir(pickleHome)
  await mkdir(keychain)
  await Bun.write(join(keychain, 'SERVICE_TOKEN'), canary)
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

async function runPickle(root: string, args: readonly string[]) {
  const child = Bun.spawn({
    cmd: [requiredValue(Bun.which('bun')), pickleCliPath, ...args],
    cwd: root,
    env: {
      ...Bun.env,
      CI: 'true',
      PICKLE_HOME: pickleHome,
      PICKLE_CACHE_ROOT: pickleHome,
      PICKLE_KEYCHAIN_DIR: keychain,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function expectStopped(pidFile: string): Promise<void> {
  const pid = Number(await Bun.file(pidFile).text())
  const deadline = Date.now() + 5_000
  while (isAlive(pid) && Date.now() < deadline) await Bun.sleep(25)
  expect(isAlive(pid), `service process ${pid}`).toBe(false)
}

async function hookLog(root: string): Promise<string[]> {
  const file = Bun.file(join(root, 'hooks.log'))
  if (!(await file.exists())) return []
  return (await file.text()).trim().split('\n')
}

test('a service starts before the app, its export reaches the app and hooks, and teardown runs after a failure', async () => {
  const project = await createProject('services-and-hooks', (ports) => ({
    services: mailServiceConfig(ports),
    hooks,
  }))
  const junit = join(workspace, 'services-junit.xml')

  const run = await runPickle(project.root, [
    'run',
    '--reporter',
    'ndjson',
    '--application-output',
    'stdout',
    '--output',
    `junit=${junit}`,
  ])

  expect(run.stderr).not.toContain('must not launch a browser')
  expect(run.exitCode).toBe(1)
  const results = reporterResults(run.stdout)
  expect(results.map(({ scenario, state }) => [scenario.name, state])).toEqual([
    ['Reads the mail URL', 'passed'],
    ['Fails on purpose', 'failed'],
    ['Untagged', 'passed'],
  ])

  expect(await hookLog(project.root)).toEqual([
    'beforeFeature Mail',
    `beforeScenario Reads the mail URL #1 ${project.mailUrl}`,
    'seed Reads the mail URL',
    'afterScenario Reads the mail URL passed',
    `beforeScenario Fails on purpose #1 ${project.mailUrl}`,
    'seed Fails on purpose',
    'afterScenario Fails on purpose failed',
    'afterFeature Mail',
    'beforeFeature Other',
    `beforeScenario Untagged #1 ${project.mailUrl}`,
    'afterScenario Untagged passed',
    'afterFeature Other',
  ])

  // The failing teardown is recorded without hiding the Scenario's own failure.
  const broken = requiredValue(results[1]).attempts.at(-1)
  expect(broken?.message).toContain('Expected response status 500')
  expect(broken?.diagnostics).toContainEqual(
    expect.objectContaining({
      origin: 'runner',
      level: 'error',
      message: expect.stringContaining(
        'afterScenario hook #2 ("bun digest.ts TEARDOWN_TOKEN hook-token.sha256; echo "teardown token=$TEARDOWN_TOKEN"; exit 4") failed with exit code 4. Output:\nteardown token=<secret:SERVICE_TOKEN>',
      ),
    }),
  )
  expect(run.stderr).toContain(
    'WARN afterScenario hook #2 ("bun digest.ts TEARDOWN_TOKEN hook-token.sha256; echo "teardown token=$TEARDOWN_TOKEN"; exit 4") failed with exit code 4',
  )

  // The real secret reached the service and the hook through their env.
  const canaryDigest = new Bun.CryptoHasher('sha256')
    .update(canary)
    .digest('hex')
  for (const file of ['mail-token.sha256', 'hook-token.sha256']) {
    expect(await Bun.file(join(project.root, file)).text(), file).toBe(
      canaryDigest,
    )
  }

  // Service output is captured like application output, with its secret
  // redacted, in the persisted run (the reporter shows runner results only).
  const persisted = await filesUnder(pickleHome)
  const withServiceOutput = await Promise.all(
    persisted.map((file) =>
      fileContains(file, '[mail] token=<secret:SERVICE_TOKEN>'),
    ),
  )
  expect(withServiceOutput.some(Boolean)).toBe(true)

  await expectStopped(join(project.root, 'mail.pid'))
  expect(run.stdout).not.toContain(canary)
  expect(run.stderr).not.toContain(canary)
  const files = [...persisted, junit]
  for (const file of files) {
    expect(await fileContains(file, canary), file).toBe(false)
  }
})

test('a service that never becomes ready fails the run with its name', async () => {
  const project = await createProject('service-timeout', (ports) => ({
    services: mailServiceConfig(ports, {
      command: 'sleep 30',
      startupTimeoutMs: 300,
    }),
  }))

  const run = await runPickle(project.root, ['run'])

  expect(run.exitCode).toBe(2)
  expect(run.stderr).toContain(
    `ERROR Service "mail" failed to start within 300ms. Command: "sleep 30", Port: `,
  )
  expect(await hookLog(project.root)).toEqual([])
})

test('a failing beforeScenario hook is an infrastructure error, teardown still runs, and services stop', async () => {
  const project = await createProject('before-hook-failure', (ports) => ({
    services: mailServiceConfig(ports),
    hooks: {
      beforeScenario: [
        { command: 'echo "database is down" >&2; exit 3', tags: '@broken' },
      ],
      afterScenario: [
        log('afterScenario $PICKLE_SCENARIO_NAME $PICKLE_SCENARIO_STATE'),
      ],
    },
  }))

  const run = await runPickle(project.root, ['run', '--reporter', 'ndjson'])

  expect(run.exitCode).toBe(1)
  const broken = reporterResults(run.stdout).find(
    ({ scenario }) => scenario.name === 'Fails on purpose',
  )
  // CI retries an infrastructure error once; the hooks run for each attempt.
  expect(broken?.state).toBe('infrastructure-error')
  expect(broken?.attempts).toHaveLength(2)
  expect(broken?.attempts.at(-1)?.message).toBe(
    'beforeScenario hook #1 ("echo "database is down" >&2; exit 3") failed with exit code 3. Output:\ndatabase is down',
  )
  expect(await hookLog(project.root)).toEqual([
    'afterScenario Reads the mail URL passed',
    'afterScenario Fails on purpose infrastructure-error',
    'afterScenario Fails on purpose infrastructure-error',
    'afterScenario Untagged passed',
  ])
  await expectStopped(join(project.root, 'mail.pid'))
})
