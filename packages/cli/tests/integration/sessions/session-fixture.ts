import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  resolveLocalProjectStorage,
  type TestResult,
  testResultSchema,
} from '@pickle-spec/runner'
import { z } from 'zod'

/**
 * A temp project with one setup Scenario that signs in with
 * `<secret:ADMIN_PASSWORD>` and three Scenarios that reuse its session. The
 * fake web automation keeps cookies in memory, counts sign-ins, and records
 * every model-facing call to a log outside the project and PICKLE_HOME.
 */
export interface SessionProject {
  root: string
  pickleHome: string
  keychain: string
  /** Lives outside every scanned root. */
  logDirectory: string
  signInLog: string
  modelInputLog: string
  sentinel: string
  directories: string[]
}

export const setupName = 'Sign in as the administrator'
export const dependentNames = [
  'Administrator sees orders',
  'Administrator sees invoices',
  'Administrator sees customers',
]

const setupFeature = `@pickle:id:specsignin0000000 @pickle:state:active
Feature: Sign in
  @pickle:id:scnsignin00000000 @pickle:setup:admin
  Scenario: ${setupName}
    Given I am on "/login"
    When I enter <secret:ADMIN_PASSWORD> into the password field
    And I press the sign in button
    Then the dashboard heading is visible
`

const dependentFeature = `@pickle:id:specadmin00000000 @pickle:state:active @pickle:session:admin
Feature: Administration
  @pickle:id:scnorders00000000
  Scenario: ${dependentNames[0]}
    Then the orders table is visible

  @pickle:id:scninvoices000000
  Scenario: ${dependentNames[1]}
    Then the invoices table is visible

  @pickle:id:scncustomers00000
  Scenario: ${dependentNames[2]}
    Then the customers table is visible
`

const fakeFactory = `import { appendFile } from 'node:fs/promises'

const env = process.env

async function record(kind, args) {
  await appendFile(env.PICKLE_SESSION_MODEL_LOG, JSON.stringify({ kind, args }) + '\\n')
}

function literal(template) {
  return template.segments.map((segment) => segment.literal ?? '').join('')
}

function observed(prompt) {
  if (prompt.includes('%ADMIN_PASSWORD%')) {
    return { selector: '#password', method: 'fill', arguments: ['%ADMIN_PASSWORD%'] }
  }
  if (prompt.includes('sign in button')) return { selector: '#submit', method: 'click' }
  if (prompt.includes('dashboard')) return { selector: '#dashboard', method: 'click' }
  return { selector: '#table', method: 'click' }
}

function sessionCookie() {
  const seconds = Number(env.PICKLE_SESSION_COOKIE_SECONDS ?? 0)
  return {
    name: 'session',
    value: 'signed-in',
    domain: 'app.test',
    path: '/',
    expires: seconds > 0 ? Date.now() / 1000 + seconds : -1,
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
  }
}

function automation() {
  let state = { version: 1, cookies: [], origins: [] }
  let typedPassword
  return {
    async navigate() {},
    async observe(prompt, _signal, options) {
      await record('observe', [prompt, options ?? null])
      return [{ description: 'element', handle: observed(prompt) }]
    },
    async act(...args) {
      await record('act', args)
      return { success: false, message: 'act is not used by this fixture' }
    },
    async verify(...args) {
      await record('verify', args)
      return { meetsExpectation: false, actualState: 'verify is not used' }
    },
    async compileAssertion(...args) {
      await record('compileAssertion', args)
      return []
    },
    async executeInstruction(instruction, _bindings, _signal, secrets) {
      if (instruction.kind === 'fill') {
        typedPassword = instruction.value.segments
          .map((segment) => (segment.secret ? secrets?.(segment.secret) : segment.literal))
          .join('')
        return { success: true }
      }
      if (instruction.kind === 'click') {
        if (env.PICKLE_SESSION_ECHO_SECRET === 'true') {
          // An application that echoes the typed password in its error.
          return { success: false, message: 'Sign-in rejected the password ' + typedPassword }
        }
        if (env.PICKLE_SESSION_FAIL_SIGN_IN === 'true') return { success: true }
        const digest = new Bun.CryptoHasher('sha256').update(typedPassword ?? '').digest('hex')
        if (digest !== env.PICKLE_SESSION_EXPECTED_PASSWORD_SHA256) {
          return { success: false, message: 'wrong password' }
        }
        state = { version: 1, cookies: [sessionCookie()], origins: [] }
        await appendFile(env.PICKLE_SESSION_SIGN_IN_LOG, 'sign-in\\n')
        return { success: true }
      }
      if (instruction.kind === 'visible') {
        const delay = Number(env.PICKLE_SESSION_STEP_DELAY_MS ?? 0)
        if (delay > 0 && literal(instruction.locator.selector) === '#table') {
          await Bun.sleep(delay)
        }
        return state.cookies.length > 0
          ? { success: true }
          : { success: false, actualState: 'signed out', message: 'not signed in' }
      }
      return { success: true }
    },
    async exportSessionState() {
      return state
    },
    async importSessionState(restored) {
      state = restored
    },
    async readIsolationState() {
      return { cookieCount: state.cookies.length, storageKeyCount: 0 }
    },
    async screenshot() {
      return new Uint8Array([137, 80, 78, 71])
    },
    async close() {},
  }
}

export default {
  webAutomationFactory: {
    async launch() {
      return {
        async openContext() {
          return automation()
        },
        async close() {},
      }
    },
  },
  adapters: {
    kiosk: {
      async openSession() {
        throw new Error('kiosk sessions are not opened by this fixture')
      },
    },
  },
}
`

async function tempDirectory(directories: string[], name: string) {
  const directory = await mkdtemp(join(tmpdir(), `${name}-`))
  directories.push(directory)
  return directory
}

export async function createSessionProject(
  config: Record<string, z.core.util.JSONType> = {},
): Promise<SessionProject> {
  const directories: string[] = []
  const root = await tempDirectory(directories, 'pickle-session-project')
  const pickleHome = await tempDirectory(directories, 'pickle-session-home')
  const keychain = await tempDirectory(directories, 'pickle-session-keychain')
  const logDirectory = await tempDirectory(directories, 'pickle-session-log')
  const sentinel = `canary-admin-password-${crypto.randomUUID()}`
  await mkdir(join(root, 'features'))
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      applicationRevision: 'sessions-app-1',
      secrets: { ADMIN_PASSWORD: { keychain: 'ADMIN_PASSWORD' } },
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: { baseUrl: 'https://app.test' },
        },
      },
      ...config,
    }),
  )
  await Bun.write(join(root, 'features/sign-in.feature'), setupFeature)
  await Bun.write(
    join(root, 'features/administration.feature'),
    dependentFeature,
  )
  await Bun.write(join(root, 'pickle.extensions.ts'), fakeFactory)
  await Bun.write(join(keychain, 'ADMIN_PASSWORD'), sentinel)
  return {
    root,
    pickleHome,
    keychain,
    logDirectory,
    signInLog: join(logDirectory, 'sign-ins.log'),
    modelInputLog: join(logDirectory, 'model-input.log'),
    sentinel,
    directories,
  }
}

export async function removeSessionProject(
  project: SessionProject,
): Promise<void> {
  await Promise.all(
    project.directories.map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
}

export interface PickleExecution {
  exitCode: number
  stdout: string
  stderr: string
}

export const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')

/** The child environment for a session project; never holds the secret value. */
export function pickleEnvironment(
  project: SessionProject,
  environment: Record<string, string> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...Bun.env,
    CI: 'true',
    PICKLE_HOME: project.pickleHome,
    PICKLE_CACHE_ROOT: project.pickleHome,
    PICKLE_KEYCHAIN_DIR: project.keychain,
    PICKLE_SESSION_SIGN_IN_LOG: project.signInLog,
    PICKLE_SESSION_MODEL_LOG: project.modelInputLog,
    // Only a digest reaches the child; the value itself lives in the keychain.
    PICKLE_SESSION_EXPECTED_PASSWORD_SHA256: new Bun.CryptoHasher('sha256')
      .update(project.sentinel)
      .digest('hex'),
    ...environment,
  }
  delete env.ADMIN_PASSWORD
  return env
}

export async function runPickle(
  project: SessionProject,
  args: readonly string[],
  environment: Record<string, string> = {},
): Promise<PickleExecution> {
  const bunPath = Bun.which('bun')
  if (!bunPath) throw new Error('Bun executable missing')
  const child = Bun.spawn({
    cmd: [bunPath, pickleCliPath, ...args],
    cwd: project.root,
    env: pickleEnvironment(project, environment),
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

export function reporterResults(stdout: string): TestResult[] {
  return stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      const record = z
        .object({
          kind: z.string().optional(),
          result: testResultSchema.optional(),
        })
        .parse(JSON.parse(line))
      return record.kind === 'test-result' && record.result
        ? [record.result]
        : []
    })
}

/** Persisted Test run ids, oldest first. */
export async function persistedRunIds(
  project: SessionProject,
): Promise<string[]> {
  const storage = resolveLocalProjectStorage(project.root, project.pickleHome)
  const entries = await readdir(storage.runsDirectory, { withFileTypes: true })
  const runs = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => ({
        id: entry.name,
        modified: (await stat(join(storage.runsDirectory, entry.name))).mtimeMs,
      })),
  )
  return runs
    .toSorted((left, right) => left.modified - right.modified)
    .map(({ id }) => id)
}

export async function signInCount(project: SessionProject): Promise<number> {
  const file = Bun.file(project.signInLog)
  if (!(await file.exists())) return 0
  return (await file.text()).split('\n').filter(Boolean).length
}

export async function filesUnder(root: string): Promise<string[]> {
  const files: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) files.push(...(await filesUnder(path)))
    else if (entry.isFile()) files.push(path)
  }
  return files
}

export async function fileContains(
  path: string,
  value: string,
): Promise<boolean> {
  const bytes = Buffer.from(await Bun.file(path).arrayBuffer())
  return bytes.includes(Buffer.from(value))
}
