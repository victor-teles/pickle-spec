import {
  ignoreTag,
  type ScenarioSelection,
  scenarioRevision,
} from '@pickle-spec/spec'
import {
  appendSyntheticScenarioStartedEvent,
  finishRun,
} from '../../execution-cache/scenario/scenario-cache-run'
import { runScenario } from '../run-scenario'
import type {
  ExecutionTargetAdapter,
  ExecutionTargetProfile,
  RunEvent,
  RunScenarioInput,
  ScenarioAttempt,
  ScenarioAttemptSession,
  ScenarioRun,
  SessionStateValue,
  TestResult,
  TestResultState,
} from '../run-scenario-types'
import { isFlakyResult } from '../run-scenario-types'
import {
  createSyntheticTestResult,
  durationMs,
  withFinalAttempt,
} from '../scenario/scenario-results'
import { sessionAdditionalData } from './session-crypto'
import type {
  SessionCapture,
  SessionKey,
  SessionRegistry,
  SessionSetupRun,
} from './session-registry'

export interface ScheduledScenario {
  index: number
  selection: ScenarioSelection
  target: {
    executionTargetProfile: ExecutionTargetProfile
    adapter: ExecutionTargetAdapter
  }
  input: Omit<RunScenarioInput, 'onEvent' | 'session'>
}

export interface ScheduledSessionRun {
  scheduled: ScheduledScenario
  run: ScenarioRun
}

export type ScheduledEventSink = (
  event: RunEvent,
  scheduled: ScheduledScenario,
) => void | Promise<void>

export interface RunSessionScheduledScenarioInput {
  scheduled: ScheduledScenario
  sessions: SessionRegistry
  setupRuns: Map<string, ScheduledSessionRun>
  runs: ScenarioRun[]
  onEvent?: ScheduledEventSink
}

export type AttemptAnnotation = (attempt: ScenarioAttempt) => ScenarioAttempt

function registryKey(key: SessionKey): string {
  return `${key.name}\0${key.profileId}`
}

function setupFailedMessage(
  setupName: string,
  sessionName: string,
  state: TestResultState,
): string {
  return `Setup Scenario "${setupName}" for session "${sessionName}" did not pass (${state}).`
}

export function annotateEvent(
  event: RunEvent,
  annotate: AttemptAnnotation,
): RunEvent {
  return event.type === 'scenario-finished'
    ? { ...event, attempt: annotate(event.attempt) }
    : event
}

export function annotateRun(
  run: ScenarioRun,
  annotate: AttemptAnnotation,
): ScenarioRun {
  return {
    events: run.events.map((event) => annotateEvent(event, annotate)),
    result: { ...run.result, attempts: run.result.attempts.map(annotate) },
  }
}

function withDefaultSession(
  session: ScenarioAttemptSession,
): AttemptAnnotation {
  return (attempt) => (attempt.session ? attempt : { ...attempt, session })
}

/** Renumbers a refresh run's attempts after the setup's earlier attempts. */
function refreshAnnotation(offset: number, name: string): AttemptAnnotation {
  return (attempt) => ({
    ...attempt,
    attempt: attempt.attempt + offset,
    session: {
      ...(attempt.session ?? { name, role: 'setup', outcome: 'not-captured' }),
      trigger: 'expired',
    },
  })
}

export function shiftEventScope(event: RunEvent, offset: number): RunEvent {
  return 'scope' in event
    ? {
        ...event,
        scope: { ...event.scope, attempt: event.scope.attempt + offset },
      }
    : event
}

function eventSink(
  input: RunSessionScheduledScenarioInput,
  scheduled: ScheduledScenario,
  transform: (event: RunEvent) => RunEvent,
): RunScenarioInput['onEvent'] {
  const onEvent = input.onEvent
  return onEvent ? (event) => onEvent(transform(event), scheduled) : undefined
}

function setupCapture(
  scheduled: ScheduledScenario,
  name: string,
  capture: SessionCapture,
): (state: SessionStateValue) => Promise<void> {
  const { adapter, executionTargetProfile } = scheduled.target
  const { input } = scheduled
  return (state) =>
    capture({
      state,
      description: adapter.describeSessionState?.(state),
      adapterKind:
        adapter.executionCache?.adapterKind ??
        executionTargetProfile.adapter ??
        'custom',
      additionalData: sessionAdditionalData({
        projectKey: input.projectKey ?? input.executionCache?.projectKey ?? '',
        sessionName: name,
        profileId: executionTargetProfile.id,
        setupScenarioRevision: scenarioRevision(scheduled.selection.scenario),
        targetConfigurationFingerprint:
          adapter.executionCache?.targetConfigurationFingerprint ?? '',
      }),
    })
}

/** Appends attempts to a result and recomputes its state and flaky flag. */
export function mergedResult(
  result: TestResult,
  additional: readonly ScenarioAttempt[],
): TestResult {
  const attempts = [...result.attempts, ...additional]
  const first = attempts[0] ?? result.attempts[0]
  const final = attempts.at(-1) ?? result.attempts[0]
  if (!first || !final) return result
  const merged: TestResult = {
    ...result,
    state: final.state,
    finishedAt: final.finishedAt,
    durationMs: durationMs(first.startedAt, final.finishedAt),
    attempts,
  }
  if (isFlakyResult(attempts, final.state)) merged.flaky = true
  else delete merged.flaky
  return merged
}

async function runSetupScenario(
  input: RunSessionScheduledScenarioInput,
  key: SessionKey,
): Promise<ScenarioRun> {
  const { scheduled } = input
  const annotate = withDefaultSession({
    name: key.name,
    role: 'setup',
    outcome: 'not-captured',
  })
  let setupRun: ScenarioRun | undefined
  await input.sessions.runSetup(key, async (capture) => {
    const run = annotateRun(
      await runScenario({
        ...scheduled.input,
        session: {
          role: 'setup',
          name: key.name,
          capture: setupCapture(scheduled, key.name, capture),
        },
        onEvent: eventSink(input, scheduled, (event) =>
          annotateEvent(event, annotate),
        ),
      }),
      annotate,
    )
    setupRun = run
    input.setupRuns.set(registryKey(key), { scheduled, run })
    return run.result.state
  })
  if (!setupRun) throw new Error('The setup Scenario did not produce a result')
  return setupRun
}

function refreshSetup(
  input: RunSessionScheduledScenarioInput,
  key: SessionKey,
): SessionSetupRun {
  return async (capture) => {
    const setup = input.setupRuns.get(registryKey(key))
    if (!setup) return 'infrastructure-error'
    const offset = setup.run.result.attempts.at(-1)?.attempt ?? 0
    const annotate = refreshAnnotation(offset, key.name)
    const refreshed = annotateRun(
      await runScenario({
        ...setup.scheduled.input,
        session: {
          role: 'setup',
          name: key.name,
          capture: setupCapture(setup.scheduled, key.name, capture),
          trigger: 'expired',
        },
        onEvent: eventSink(input, setup.scheduled, (event) =>
          annotateEvent(shiftEventScope(event, offset), annotate),
        ),
      }),
      annotate,
    )
    const merged: ScenarioRun = {
      events: [...setup.run.events, ...refreshed.events],
      result: mergedResult(setup.run.result, refreshed.result.attempts),
    }
    setup.run = merged
    input.runs[setup.scheduled.index] = merged
    return refreshed.result.state
  }
}

/**
 * Records a scheduled Scenario that did not run, such as a dependent whose
 * setup failed or a Scenario after the failure limit, with one attempt.
 */
export async function syntheticScheduledRun(
  input: RunSessionScheduledScenarioInput,
  state: 'skipped' | 'cancelled',
  message: string,
  session?: ScenarioAttemptSession,
): Promise<ScenarioRun> {
  const runInput: RunScenarioInput = {
    ...input.scheduled.input,
    onEvent: eventSink(input, input.scheduled, (event) => event),
  }
  const synthetic = createSyntheticTestResult(
    runInput,
    'adaptive',
    state,
    message,
  )
  const result = session ? withFinalAttempt(synthetic, { session }) : synthetic
  const events: RunEvent[] = []
  await appendSyntheticScenarioStartedEvent(events, runInput, result)
  return finishRun(runInput, events, result)
}

async function runDependentScenario(
  input: RunSessionScheduledScenarioInput,
  key: SessionKey,
): Promise<ScenarioRun> {
  const { scheduled } = input
  const acquisition = await input.sessions.acquire(
    key,
    refreshSetup(input, key),
    scheduled.input.signal,
  )
  if (acquisition.kind === 'cancelled') {
    return syntheticScheduledRun(
      input,
      'cancelled',
      `Scenario cancelled while waiting for session "${key.name}"`,
      { name: key.name, role: 'dependent', outcome: 'setup-failed' },
    )
  }
  if (acquisition.kind === 'unavailable') {
    const setup = input.setupRuns.get(registryKey(key))
    const setupName =
      setup?.scheduled.selection.scenario.name ?? `@pickle:setup:${key.name}`
    return syntheticScheduledRun(
      input,
      'skipped',
      setupFailedMessage(setupName, key.name, acquisition.setupState),
      { name: key.name, role: 'dependent', outcome: 'setup-failed' },
    )
  }
  const annotate = withDefaultSession({
    name: key.name,
    role: 'dependent',
    outcome: 'restored',
  })
  return annotateRun(
    await runScenario({
      ...scheduled.input,
      session: { role: 'dependent', name: key.name, restore: acquisition.open },
      onEvent: eventSink(input, scheduled, (event) =>
        annotateEvent(event, annotate),
      ),
    }),
    annotate,
  )
}

/**
 * Runs one scheduled Scenario. Setup Scenarios capture their session state;
 * dependents wait for the setup, restore the state per attempt, and are
 * skipped when the setup did not pass.
 */
export function runSessionScheduledScenario(
  input: RunSessionScheduledScenarioInput,
): Promise<ScenarioRun> {
  const { scheduled } = input
  const { scenario } = scheduled.selection
  const session = scenario.session
  if (
    !session ||
    (session.role === 'dependent' && scenario.tags.includes(ignoreTag))
  ) {
    return runScenario({
      ...scheduled.input,
      onEvent: eventSink(input, scheduled, (event) => event),
    })
  }
  const key = {
    name: session.name,
    profileId: scheduled.target.executionTargetProfile.id,
  }
  return session.role === 'setup'
    ? runSetupScenario(input, key)
    : runDependentScenario(input, key)
}
