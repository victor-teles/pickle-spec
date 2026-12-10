import type {
  RunEvent,
  ScenarioAttempt,
  ScenarioAttemptSession,
} from '@pickle-spec/runner'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { projectLiveSnapshot } from '../../../../src/features/runs/result/live-result-projection'
import { SessionContextLine } from '../../../../src/features/runs/result/session-context'
import {
  sessionContext,
  sessionRefreshLabel,
  sessionRowLabel,
} from '../../../../src/features/runs/result/session-presentation'
import { requiredValue } from '../../../../src/required-value'

const setupScenario = { id: 'scnsetupaaaaaaaa', name: 'Sign in as admin' }
const dependentScenario = { id: 'scnordersbbbbbbb', name: 'Admin sees orders' }
const skippedMessage =
  'Setup Scenario "Sign in as admin" for session "admin" did not pass (failed).'

function envelope(sequence: number) {
  return {
    schemaVersion: 2 as const,
    sequence,
    occurredAt: `2026-08-23T12:00:${String(sequence).padStart(2, '0')}.000Z`,
  }
}

function attempt(
  number: number,
  session: ScenarioAttemptSession,
  state: ScenarioAttempt['state'] = 'passed',
  message?: string,
): ScenarioAttempt {
  return {
    attempt: number,
    startedAt: '2026-08-23T12:00:00.000Z',
    finishedAt: '2026-08-23T12:00:01.000Z',
    durationMs: 1000,
    state,
    message,
    steps: [],
    evidenceAvailability: [],
    session,
  }
}

function scope(scenarioId: string, attemptNumber: number) {
  return {
    scenarioId,
    executionTargetProfileId: 'chrome',
    attempt: attemptNumber,
  }
}

function finished(
  sequence: number,
  scenario: { id: string; name: string },
  finishedAttempt: ScenarioAttempt,
): RunEvent {
  return {
    ...envelope(sequence),
    type: 'scenario-finished',
    specification: { name: 'Admin', uri: 'features/admin.feature' },
    scenario,
    executionTargetProfile: { id: 'chrome' },
    scope: scope(scenario.id, finishedAttempt.attempt),
    attempt: finishedAttempt,
  }
}

function started(
  sequence: number,
  scenario: { id: string; name: string },
  attemptNumber: number,
): RunEvent {
  return {
    ...envelope(sequence),
    type: 'scenario-started',
    scenario,
    executionTargetProfile: { id: 'chrome' },
    scope: scope(scenario.id, attemptNumber),
  }
}

const setupAttempt = attempt(1, {
  name: 'admin',
  role: 'setup',
  outcome: 'captured',
})
const restoredAttempt = attempt(1, {
  name: 'admin',
  role: 'dependent',
  outcome: 'restored',
})

function snapshotOf(events: RunEvent[]) {
  return projectLiveSnapshot({
    runId: 'run-81',
    specificationUri: 'features/admin.feature',
    phase: 'running',
    events,
  })
}

test('labels setup results and skipped dependents in the results table', () => {
  expect(sessionRowLabel(setupAttempt)).toEqual({
    kind: 'setup',
    text: 'Setup · admin',
  })
  expect(
    sessionRowLabel(
      attempt(
        1,
        { name: 'admin', role: 'dependent', outcome: 'setup-failed' },
        'skipped',
        skippedMessage,
      ),
    ),
  ).toEqual({ kind: 'reason', text: skippedMessage })
  expect(sessionRowLabel(restoredAttempt)).toBeUndefined()
})

test('links a dependent to the setup result whose session it reused', () => {
  const snapshot = snapshotOf([
    finished(1, setupScenario, setupAttempt),
    finished(2, dependentScenario, restoredAttempt),
  ])
  const dependent = requiredValue(
    snapshot.manifest?.results.find(
      (result) => result.scenario.id === dependentScenario.id,
    ),
  )

  const context = sessionContext(snapshot, dependent, restoredAttempt)

  expect(context).toMatchObject({
    kind: 'dependent',
    prefix: 'Reused session admin from',
    setupName: 'Sign in as admin',
    setupLocation: { scenarioId: setupScenario.id, attempt: 1 },
  })
  const markup = renderToStaticMarkup(
    <SessionContextLine
      snapshot={snapshot}
      result={dependent}
      attempt={restoredAttempt}
      onSelectLocation={() => {}}
    />,
  )
  expect(markup).toContain('Reused session admin from')
  expect(markup).toContain('<button')
  expect(markup).toContain('Sign in as admin')
})

test('explains a dependent that did not run because its setup failed', () => {
  const failedSetup = attempt(
    1,
    { name: 'admin', role: 'setup', outcome: 'not-captured' },
    'failed',
  )
  const skipped = attempt(
    1,
    { name: 'admin', role: 'dependent', outcome: 'setup-failed' },
    'skipped',
    skippedMessage,
  )
  const snapshot = snapshotOf([
    finished(1, setupScenario, failedSetup),
    finished(2, dependentScenario, skipped),
  ])
  const dependent = requiredValue(snapshot.manifest?.results[1])

  const markup = renderToStaticMarkup(
    <SessionContextLine
      snapshot={snapshot}
      result={dependent}
      attempt={skipped}
    />,
  )

  expect(markup).toContain('Not run: setup Scenario')
  expect(markup).toContain('did not pass')
})

test('labels a setup refresh attempt and keeps it on the setup row', () => {
  const refresh = attempt(2, {
    name: 'admin',
    role: 'setup',
    outcome: 'captured',
    trigger: 'expired',
  })
  const running = snapshotOf([
    finished(1, setupScenario, setupAttempt),
    started(2, setupScenario, 2),
  ])
  expect(running.manifest?.results).toHaveLength(1)
  expect(
    running.manifest?.results[0]?.attempts.map((item) => item.attempt),
  ).toEqual([1, 2])

  const snapshot = snapshotOf([
    finished(1, setupScenario, setupAttempt),
    started(2, setupScenario, 2),
    finished(3, setupScenario, refresh),
  ])
  const setup = requiredValue(snapshot.manifest?.results[0])
  expect(snapshot.manifest?.results).toHaveLength(1)
  expect(setup.attempts).toHaveLength(2)
  const markup = renderToStaticMarkup(
    <SessionContextLine snapshot={snapshot} result={setup} attempt={refresh} />,
  )
  expect(markup).toContain('Setup for session admin')
  expect(markup).toContain(sessionRefreshLabel)
})
