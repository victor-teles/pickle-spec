import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  openTestRunStore,
  type RunEvent,
  type TestResult,
} from '@pickle-spec/runner'
import {
  parseSpecification,
  type ScenarioSelection,
  type Specification,
} from '@pickle-spec/spec'
import type { z } from 'zod'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadConfig } from '../../../src/configuration/config'
import { checkProject } from '../../../src/configuration/project'
import {
  projectSessionErrors,
  validateProjectSessions,
} from '../../../src/configuration/project-sessions'
import {
  declaredSecretValues,
  projectSecretHandleNames,
  resolveConfigSecrets,
  resolveSecretHandleValues,
} from '../../../src/configuration/secrets'
import { diagnoseProjectSetup } from '../../../src/doctor/setup-checks'
import { resolveRunSecretHandles } from '../../../src/run/project-run/secret-handles'
import {
  prepareRunSelection,
  rerunTargetPredicate,
  selectedTargetFilter,
} from '../../../src/run/project-run/selection'

const directories: string[] = []
const secretNames = ['ADMIN_PASSWORD', 'ACCOUNT_NUMBER']
const savedEnvironment = new Map<string, string | undefined>()

beforeEach(() => {
  for (const name of secretNames) {
    savedEnvironment.set(name, process.env[name])
    delete process.env[name]
  }
})

afterEach(async () => {
  for (const [name, value] of savedEnvironment) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function projectDirectory(
  config: Record<string, z.core.util.JSONType>,
  files: Record<string, string> = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'pickle-sessions-'))
  directories.push(root)
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfiles: {
        web: { adapter: 'web', web: { baseUrl: 'http://localhost:3000' } },
      },
      ...config,
    }),
  )
  for (const [path, source] of Object.entries(files)) {
    await Bun.write(join(root, path), source)
  }
  return root
}

function credentialStore(values: Record<string, string>) {
  return {
    async get(name: string) {
      return values[name]
    },
    async has(name: string) {
      return name in values
    },
  }
}

const setupSource = `@pickle:state:active
Feature: Sign in
  @pickle:setup:admin
  Scenario: Sign in as the administrator
    Given I am on "/login"
    When I enter <secret:ADMIN_PASSWORD> into the password field
`

const dependentSource = `@pickle:state:active @pickle:session:admin
Feature: Orders
  Scenario: Administrator sees orders
    Given I am on "/orders"
    Then the orders table is visible
`

function specifications(): Specification[] {
  return [
    parseSpecification({
      uri: 'features/sign-in.feature',
      source: setupSource,
    }),
    parseSpecification({
      uri: 'features/orders.feature',
      source: dependentSource,
    }),
  ]
}

test('accepts a sessions block and bounds maxAgeMinutes', async () => {
  const valid = await projectDirectory({
    sessions: { admin: { maxAgeMinutes: 1440 } },
  })
  expect((await loadConfig(undefined, valid)).sessions).toEqual({
    admin: { maxAgeMinutes: 1440 },
  })

  const tooLong = await projectDirectory({
    sessions: { admin: { maxAgeMinutes: 1441 } },
  })
  await expect(loadConfig(undefined, tooLong)).rejects.toThrow(
    'sessions.maxAgeMinutes must be less than or equal to 1440',
  )
  const zero = await projectDirectory({
    sessions: { admin: { maxAgeMinutes: 0 } },
  })
  await expect(loadConfig(undefined, zero)).rejects.toThrow(
    'sessions.maxAgeMinutes must be an integer greater than or equal to 1',
  )
  const badName = await projectDirectory({
    sessions: { 'admin user': { maxAgeMinutes: 5 } },
  })
  await expect(loadConfig(undefined, badName)).rejects.toThrow(
    'sessions key "admin user" must be a session name',
  )
  const unknownKey = await projectDirectory({
    sessions: { admin: { reuseAcrossRuns: true } },
  })
  await expect(loadConfig(undefined, unknownKey)).rejects.toThrow()
})

test('resolves a secret handle from the environment before the credential store', async () => {
  const config = { secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } } }
  const store = credentialStore({ 'admin-password': 'canary-stored-value' })
  const reference = {
    name: 'ADMIN_PASSWORD',
    uri: 'features/a.feature',
    line: 4,
  }

  expect(await resolveSecretHandleValues(config, [reference], store)).toEqual(
    new Map([['ADMIN_PASSWORD', 'canary-stored-value']]),
  )

  process.env.ADMIN_PASSWORD = 'canary-environment-value'
  expect(await resolveSecretHandleValues(config, [reference], store)).toEqual(
    new Map([['ADMIN_PASSWORD', 'canary-environment-value']]),
  )
  expect(await declaredSecretValues(config, store)).toEqual([
    'canary-environment-value',
  ])
})

test('fails a missing secret handle naming the handle and file, never a value', async () => {
  const config = { secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } } }

  await expect(
    resolveSecretHandleValues(
      config,
      [{ name: 'ADMIN_PASSWORD', uri: 'features/a.feature', line: 4 }],
      credentialStore({}),
    ),
  ).rejects.toThrow(
    'Secret "ADMIN_PASSWORD" is referenced by features/a.feature:4 but has no value. ' +
      'Set ADMIN_PASSWORD in the environment or store it in pickle studio → Settings → Credentials.',
  )
})

test('reports undeclared secrets and sessions entries without a setup', () => {
  const errors = projectSessionErrors(specifications(), {
    sessions: { admin: {}, reporting: { maxAgeMinutes: 5 } },
  })

  expect(errors.join('\n')).toContain('ADMIN_PASSWORD')
  expect(errors).toContain(
    'Configuration sessions.reporting has no setup Scenario. ' +
      'Tag one Scenario @pickle:setup:reporting or remove sessions.reporting, and run pickle check again.',
  )
  expect(
    validateProjectSessions(specifications(), {
      secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } },
    }),
  ).toEqual([])
})

test('pickle check rejects a dependent whose session has no setup', async () => {
  const root = await projectDirectory(
    {},
    { 'features/orders.feature': dependentSource },
  )

  await expect(checkProject({ cwd: root })).rejects.toThrow(
    /Session "admin" is reused by features\/orders.feature/,
  )
})

test('pickle check passes a valid setup and dependent project', async () => {
  const root = await projectDirectory(
    { secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } } },
    {
      'features/sign-in.feature': setupSource,
      'features/orders.feature': dependentSource,
    },
  )
  const reports: string[] = []

  await checkProject({ cwd: root, report: (message) => reports.push(message) })

  expect(reports.at(-1)).toContain('Project is valid')
})

test('pickle doctor names each secret handle without a value', async () => {
  const diagnostics = await diagnoseProjectSetup(
    {
      schemaVersion: 1,
      secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } },
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: {
            baseUrl: 'http://localhost:3000',
            browser: { modelApiKey: 'test-model-key' },
          },
        },
      },
    },
    {
      credentials: async () => credentialStore({}),
      reachable: async () => true,
      specifications: async () => specifications(),
    },
  )

  const secretCheck = diagnostics.find(
    ({ diagnostic }) => diagnostic.id === 'web.secret-handles',
  )
  expect(secretCheck?.diagnostic).toEqual({
    id: 'web.secret-handles',
    kind: 'blocked',
    message: 'Secret handles without a value: <secret:ADMIN_PASSWORD>',
    remediation: [
      {
        summary:
          'Secret "ADMIN_PASSWORD" is referenced by features/sign-in.feature:6 but has no value. ' +
          'Set ADMIN_PASSWORD in the environment or store it in pickle studio → Settings → Credentials.',
      },
    ],
  })
})

function selectionAt(index: number): ScenarioSelection {
  const specification = specifications()[index]
  const scenario = specification?.scenarios[0]
  if (!specification || !scenario) throw new Error('Expected a parsed Scenario')
  return { specification, scenario }
}

function dependentResult(profileId: string): TestResult {
  const { scenario } = selectionAt(1)
  return {
    schemaVersion: 2,
    specification: { name: 'Orders', uri: 'features/orders.feature' },
    scenario: { name: scenario.name },
    executionTargetProfile: { id: profileId },
    state: 'skipped',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 0,
    attempts: [],
  }
}

test('resolves run secrets once and redacts them from run events', async () => {
  const canary = `canary-secret-${crypto.randomUUID()}`
  let opened = 0
  const handles = await resolveRunSecretHandles(
    { secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } } },
    [selectionAt(0), selectionAt(1)],
    async () => {
      opened++
      return credentialStore({ 'admin-password': canary })
    },
  )

  expect(opened).toBe(1)
  expect(handles.secrets?.names).toEqual(['ADMIN_PASSWORD'])
  expect(handles.secrets?.value('ADMIN_PASSWORD')).toBe(canary)
  const { scenario, specification } = selectionAt(0)
  const event: RunEvent = {
    schemaVersion: 2,
    sequence: 3,
    occurredAt: '2026-01-01T00:00:00.000Z',
    type: 'step-started',
    step: { keyword: 'When ', text: `I enter ${canary}`, type: 'action' },
    scenario: { id: 'administrator-signs-in', name: scenario.name },
    executionTargetProfile: { id: 'web' },
    scope: {
      scenarioId: specification.source.uri,
      executionTargetProfileId: 'web',
      attempt: 1,
    },
  }
  const redacted = handles.redactEvent(event)

  expect(JSON.stringify(redacted)).not.toContain(canary)
  expect(JSON.stringify(redacted)).toContain('I enter <secret:ADMIN_PASSWORD>')
  const unrelated = { ...event, step: { ...event.step, text: 'I wait' } }
  expect(handles.redactEvent(unrelated)).toBe(unrelated)
})

test('runs without secret handles never open the credential store', async () => {
  let opened = 0
  const handles = await resolveRunSecretHandles(
    { secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } } },
    [selectionAt(1)],
    async () => {
      opened++
      return credentialStore({})
    },
  )

  expect(opened).toBe(0)
  expect(handles.secrets).toBeUndefined()
})

test('a rerun schedules the setup on each profile of a reselected dependent', () => {
  const setup = selectionAt(0)
  const dependent = selectionAt(1)
  const includes = rerunTargetPredicate(
    [dependentResult('chrome')],
    [setup, dependent],
  )

  expect(includes(dependent, 'chrome')).toBe(true)
  expect(includes(setup, 'chrome')).toBe(true)
  expect(includes(setup, 'firefox')).toBe(false)
  const filter = selectedTargetFilter(
    [dependentResult('chrome')],
    [setup, dependent],
  )
  expect(filter?.(setup, { id: 'chrome' })).toBe(true)
  expect(filter?.(setup, { id: 'firefox' })).toBe(false)
})

const secondDependentSource = `@pickle:state:active @pickle:session:admin
Feature: Invoices
  Scenario: Administrator sees invoices
    Given I am on "/invoices"
    Then the invoices table is visible
`

async function sessionProject(): Promise<string> {
  return projectDirectory(
    { secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } } },
    {
      'features/sign-in.feature': setupSource,
      'features/orders.feature': dependentSource,
      'features/invoices.feature': secondDependentSource,
    },
  )
}

async function selectedNames(
  root: string,
  args: Parameters<typeof prepareRunSelection>[3],
): Promise<string[]> {
  const config = await loadConfig(undefined, root)
  const prepared = await prepareRunSelection(
    openTestRunStore({ root }),
    root,
    config,
    args,
  )
  return prepared.selections.map(({ scenario }) => scenario.name)
}

test('a dependent selected alone brings its setup first', async () => {
  const root = await sessionProject()

  expect(
    await selectedNames(root, {
      selection: { scenarioName: 'Administrator sees orders' },
    }),
  ).toEqual(['Sign in as the administrator', 'Administrator sees orders'])
  expect(
    await selectedNames(root, {
      specificationUris: ['features/invoices.feature'],
    }),
  ).toEqual(['Sign in as the administrator', 'Administrator sees invoices'])
})

test('shards distribute dependents only and run the setup where needed', async () => {
  const root = await sessionProject()
  const shards = await Promise.all(
    [1, 2].map((index) =>
      selectedNames(root, { selection: { shard: { index, total: 2 } } }),
    ),
  )

  for (const shard of shards) {
    expect(shard[0]).toBe('Sign in as the administrator')
    expect(shard).toHaveLength(2)
  }
  expect(shards.flatMap((shard) => shard.slice(1)).toSorted()).toEqual([
    'Administrator sees invoices',
    'Administrator sees orders',
  ])
})

test('never uses a secret referenced by a handle as a model key', async () => {
  const savedKey = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  try {
    const root = await sessionProject()
    const config = await loadConfig(undefined, root)
    const handleNames = await projectSecretHandleNames(config, root)
    const resolved = await resolveConfigSecrets(
      config,
      credentialStore({ 'admin-password': 'canary-admin-password' }),
      handleNames,
    )

    expect([...handleNames]).toEqual(['ADMIN_PASSWORD'])
    expect(JSON.stringify(resolved)).not.toContain('canary-admin-password')
  } finally {
    if (savedKey !== undefined) process.env.ANTHROPIC_API_KEY = savedKey
  }
})
