import type {
  ScenarioAttempt,
  TestResult,
  TestResultState,
  TestRunManifest,
} from '@pickle-spec/runner'
import { expect, test } from 'vitest'
import {
  runResultKey,
  runResultRows,
} from '../../../src/features/runs/run-results-model'

function attempt(
  number: number,
  state: TestResultState,
  evidenceAvailability: ScenarioAttempt['evidenceAvailability'] = [],
): ScenarioAttempt {
  return {
    attempt: number,
    startedAt: '2026-08-30T12:00:00.000Z',
    finishedAt: '2026-08-30T12:00:01.000Z',
    durationMs: 1_000,
    state,
    steps: [],
    evidenceAvailability,
  }
}

function result(
  name: string,
  profile: string,
  attempts: ScenarioAttempt[],
): TestResult {
  const last = attempts.at(-1) ?? attempt(1, 'passed')
  return {
    schemaVersion: 2,
    specification: { name: 'Checkout', uri: 'features/checkout.feature' },
    scenario: { id: name.toLowerCase().replaceAll(' ', '-'), name },
    executionTargetProfile: { id: profile },
    state: last.state,
    startedAt: last.startedAt,
    finishedAt: last.finishedAt,
    durationMs: last.durationMs,
    attempts,
  }
}

function manifest(results: TestResult[]): TestRunManifest {
  return {
    schemaVersion: 2,
    id: 'run-1',
    startedAt: '2026-08-30T12:00:00.000Z',
    state: 'failed',
    results,
  }
}

test('lists every attempt with failures first and keeps manifest order within a state', () => {
  const rows = runResultRows(
    manifest([
      result('Complete a purchase', 'chrome', [attempt(1, 'passed')]),
      result('Review the purchase', 'chrome', [attempt(1, 'skipped')]),
      result('Pay for the order', 'chrome', [
        attempt(1, 'failed'),
        attempt(2, 'passed'),
      ]),
      result('Pay for the order', 'firefox', [attempt(1, 'cancelled')]),
      result('Open the basket', 'chrome', [attempt(1, 'infrastructure-error')]),
    ]),
  )

  expect(
    rows.map(
      (row) =>
        `${row.result.scenario.name}/${row.result.executionTargetProfile.id}/${row.attempt.attempt}/${row.state}`,
    ),
  ).toEqual([
    'Pay for the order/chrome/1/failed',
    'Open the basket/chrome/1/infrastructure-error',
    'Pay for the order/firefox/1/cancelled',
    'Complete a purchase/chrome/1/passed',
    'Pay for the order/chrome/2/passed',
    'Review the purchase/chrome/1/skipped',
  ])
})

test('keys rows by the same identity as result locations', () => {
  const rows = runResultRows(
    manifest([result('Pay for the order', 'chrome', [attempt(1, 'failed')])]),
  )
  expect(rows[0]?.key).toBe(
    runResultKey({
      runId: 'run-1',
      specificationUri: 'features/checkout.feature',
      scenarioId: 'pay-for-the-order',
      profileId: 'chrome',
      attempt: 1,
    }),
  )
})
