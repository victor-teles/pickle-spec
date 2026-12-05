import type { TestRunSummary } from '@pickle-spec/runner'
import { expect, test } from 'vitest'
import {
  failedOnlyRun,
  runBlock,
  runScope,
  runScopeLabel,
  runScopeRequest,
} from '../../../src/features/runs/run-control-model'
import { studioRunRequestSchema } from '../../../src/features/runs/run.schemas'
import type {
  StudioProject,
  StudioRunsIndex,
  StudioSpecification,
} from '../../../src/server/contracts'

const checkout: StudioSpecification = {
  id: 'checkout',
  name: 'Checkout',
  uri: 'features/checkout.feature',
  scenarios: [{ id: 'pay', name: 'Pay' }],
}

const project: StudioProject = {
  name: 'shop',
  root: '/shop',
  profiles: ['chrome'],
  suites: [],
  specifications: [checkout],
  readiness: { ready: true, reasons: [] },
}

function summary(overrides: Partial<TestRunSummary>): TestRunSummary {
  return {
    id: 'run-1',
    startedAt: '2026-09-24T10:00:00.000Z',
    finishedAt: '2026-09-24T10:01:00.000Z',
    state: 'passed',
    executionTargetProfileIds: ['chrome'],
    specificationUris: ['features/checkout.feature'],
    resultCount: 1,
    ...overrides,
  }
}

function index(runs: TestRunSummary[], activeRunIds: string[] = []) {
  return {
    runs,
    activeRunIds,
    retention: {},
    storage: {
      totalBytes: 0,
      warningThresholdBytes: 1,
      warning: false,
      pinnedRunIds: [],
    },
  } satisfies StudioRunsIndex
}

test('names and requests the narrowest selected scope', () => {
  const scenario = runScope(checkout, checkout.scenarios[0])
  expect(runScopeLabel(scenario)).toBe('Run Scenario')
  expect(runScopeRequest(scenario)).toEqual({
    paths: ['features/checkout.feature'],
    scenarioId: 'pay',
  })
  expect(runScopeLabel(runScope(checkout))).toBe('Run Specification')
  expect(runScopeRequest(runScope())).toEqual({})
  expect(runScopeLabel(runScope())).toBe('Run all')
})

test('explains a blocked run and links the Settings section that fixes it', () => {
  const blocked: StudioProject = {
    ...project,
    readiness: {
      ready: false,
      reasons: ['Store ANTHROPIC_API_KEY in Settings → Credentials'],
      checks: [
        {
          id: 'model-credential',
          status: 'blocked',
          reasons: ['Store ANTHROPIC_API_KEY in Settings → Credentials'],
        },
      ],
    },
  }
  expect(runBlock(blocked, runScope(checkout))).toEqual({
    reason: 'Store ANTHROPIC_API_KEY in Settings → Credentials',
    settingsSection: 'credentials',
  })
  expect(runBlock(project, runScope(checkout))).toBeUndefined()
  expect(runBlock({ ...project, specifications: [] }, runScope())).toEqual({
    reason: 'Create a Specification before starting a Test run.',
  })
})

test('reruns failures of the newest finished run covering the scope', () => {
  const scope = runScope(checkout)
  expect(failedOnlyRun(index([]), scope)).toEqual({
    available: false,
    reason: 'No finished Test run to rerun yet.',
  })
  expect(failedOnlyRun(index([summary({})]), scope)).toEqual({
    available: false,
    reason: 'The last Test run had no failures.',
  })
  const runs = index(
    [
      summary({ id: 'run-old', state: 'failed' }),
      summary({
        id: 'run-new',
        state: 'failed',
        finishedAt: '2026-09-24T11:00:00.000Z',
      }),
      summary({
        id: 'run-other',
        state: 'failed',
        finishedAt: '2026-09-24T12:00:00.000Z',
        specificationUris: ['features/other.feature'],
      }),
      summary({ id: 'run-active', state: 'failed', finishedAt: undefined }),
    ],
    ['run-active'],
  )
  expect(failedOnlyRun(runs, scope)).toEqual({
    available: true,
    request: { rerunId: 'run-new', failures: true },
  })
})

test('rejects Replay only combined with Cache refresh', () => {
  expect(studioRunRequestSchema.safeParse({ cacheOnly: true }).success).toBe(
    true,
  )
  const combined = studioRunRequestSchema.safeParse({
    cacheOnly: true,
    refreshCache: true,
  })
  expect(combined.success).toBe(false)
})
