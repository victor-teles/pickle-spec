import { ignoreTag, isApiOnlyScenario, isApiStep } from '@pickle-spec/spec'
import { withSharedEvidenceObservations } from '../../results/evidence-observations'
import type {
  AttemptScenarioRun,
  OpenSessionInput,
  RemainingOutcomeStep,
  RunEvent,
  ScenarioAttempt,
  ScenarioAttemptInput,
  ScenarioHookContext,
  ScenarioAttemptSession,
  StepExecution,
  TargetSession,
  TargetSessionCompletion,
  TestResultState,
  TestStepResult,
} from '../run-scenario-types'
import { testRunSchemaVersion } from '../run-scenario-types'
import { authoredPlanRunSchemaVersion } from '../run-scenario-types'
import { apiStepSessionInput, withApiSteps } from '../api/api-step-session'
import { recordExecutionError, runnerDiagnostic } from './scenario-diagnostics'
import { errorMessage } from './scenario-deadlines'
import {
  type AttemptProgress,
  attemptIdentity,
  type EmitAttemptEvent,
  type RecordStep,
} from './scenario-execution-context'
import {
  attemptEvidence,
  createTestResult,
  durationMs,
  scenarioFinishedPayload,
} from './scenario-results'
import {
  redactionBindings,
  redactString,
  stringContainsBinding,
  templateStepAt,
} from './scenario-runtime'
import {
  executeTargetSession,
  recordStepExecution,
} from './scenario-target-session'

interface InitialAttemptOutcome {
  state: 'skipped' | 'cancelled'
  message: string
}

function initialAttemptOutcome(
  input: ScenarioAttemptInput,
): InitialAttemptOutcome | undefined {
  if (input.scenario.tags.includes(ignoreTag)) {
    return { state: 'skipped', message: 'Scenario is tagged @ignore' }
  }
  if (input.signal?.aborted) {
    return {
      state: 'cancelled',
      message: 'Scenario cancelled before the logical session started',
    }
  }
  return undefined
}

interface FinishAttemptInput {
  input: ScenarioAttemptInput
  now: () => Date
  scenarioStartedAt: string
  events: RunEvent[]
  completion: TargetSessionCompletion | undefined
  progress: AttemptProgress
  emit: EmitAttemptEvent
  state: TestResultState
  steps: TestStepResult[]
  message?: string
}

function attemptSession(
  input: ScenarioAttemptInput,
  progress: AttemptProgress,
): ScenarioAttemptSession | undefined {
  const session = input.session
  if (!session) return undefined
  if (session.role === 'dependent') {
    return { name: session.name, role: 'dependent', outcome: 'restored' }
  }
  const recorded: ScenarioAttemptSession = {
    name: session.name,
    role: 'setup',
    outcome: progress.sessionCaptured ? 'captured' : 'not-captured',
  }
  if (session.trigger) recorded.trigger = session.trigger
  return recorded
}

/**
 * Gherkin outcome steps that did not run because the attempt stopped
 * earlier. Uses template steps, like recorded step results, so bound runtime
 * values never appear; secret handles stay names.
 */
function remainingOutcomeSteps(
  input: ScenarioAttemptInput,
  state: TestResultState,
  steps: readonly TestStepResult[],
): RemainingOutcomeStep[] | undefined {
  if (state === 'passed' || state === 'skipped') return undefined
  const lastRecorded = Math.max(-1, ...steps.map((step) => step.index))
  const remaining: RemainingOutcomeStep[] = []
  for (
    let index = lastRecorded + 1;
    index < input.scenario.steps.length;
    index++
  ) {
    const step = templateStepAt(input.scenario, index)
    if (step.type !== 'outcome') continue
    remaining.push({ index, keyword: step.keyword.trim(), text: step.text })
  }
  return remaining.length > 0 ? remaining : undefined
}

async function finishAttempt(
  context: FinishAttemptInput,
): Promise<AttemptScenarioRun> {
  const finishedAt = context.now().toISOString()
  const executionMode = context.progress.adaptiveEvaluated
    ? 'adaptive'
    : context.input.mode
  const attempt: ScenarioAttempt = {
    attempt: context.input.attempt,
    startedAt: context.scenarioStartedAt,
    finishedAt,
    durationMs: durationMs(context.scenarioStartedAt, finishedAt),
    state: context.state,
    steps: context.steps,
    // A Scenario of API steps only uses neither the model nor the cache.
    executionMode: isApiOnlyScenario(context.input.scenario)
      ? undefined
      : executionMode,
    inferenceCount: context.completion?.inferenceCount ?? 0,
    failureKind: context.progress.failureKind,
    fidelityPolicy: context.input.adapter.fidelityPolicy,
    message: context.message,
    diagnostics:
      context.progress.diagnostics.length > 0
        ? context.progress.diagnostics
        : undefined,
    planUse: context.input.authoredReplay?.planUse,
    session: attemptSession(context.input, context.progress),
    replayStop: context.progress.replayStop,
    remainingOutcomeSteps: remainingOutcomeSteps(
      context.input,
      context.state,
      context.steps,
    ),
    evidenceAvailability: attemptEvidence(
      context.input,
      context.steps,
      context.progress.evidenceAvailability,
      context.progress.diagnostics,
    ),
  }
  const result = createTestResult(context.input, [attempt])
  await context.emit(scenarioFinishedPayload(result), finishedAt)
  return {
    events: context.events,
    result,
    attempt,
    completion: context.completion,
    replayDiverged: context.progress.replayDiverged,
    runtimeValueExposed: context.progress.runtimeValueExposed,
    replayedStepCount: context.progress.replayedStepCount,
    adaptiveEvaluated: context.progress.adaptiveEvaluated,
  }
}

function createAttemptEmitter(
  input: ScenarioAttemptInput,
  now: () => Date,
  events: RunEvent[],
): EmitAttemptEvent {
  let sequence = 0
  return async (event, occurredAt = now().toISOString()) => {
    const versionedEvent = withSharedEvidenceObservations({
      ...event,
      schemaVersion: input.authoredReplay
        ? authoredPlanRunSchemaVersion
        : testRunSchemaVersion,
      sequence: ++sequence,
      occurredAt,
    })
    events.push(versionedEvent)
    await input.onEvent?.(versionedEvent)
    return versionedEvent
  }
}

function initialAttemptProgress(): AttemptProgress {
  return {
    state: 'passed',
    replayDiverged: false,
    runtimeValueExposed: false,
    evidenceAvailability: [],
    diagnostics: [],
    replayedStepCount: 0,
    adaptiveEvaluated: false,
  }
}

async function sessionStateInput(
  input: ScenarioAttemptInput,
): Promise<OpenSessionInput['sessionState']> {
  const session = input.session
  if (!session) return undefined
  if (session.role === 'setup') return { name: session.name, capture: true }
  return { name: session.name, restore: await session.restore() }
}

function sessionSecrets(
  input: ScenarioAttemptInput,
): OpenSessionInput['secrets'] {
  const secrets = input.secrets
  const names = input.scenario.secretNames ?? []
  if (!secrets || names.length === 0 || !input.adapter.supportsSecretHandles) {
    return undefined
  }
  const allowed = new Set(names)
  return {
    names: [...names],
    value: (name) => (allowed.has(name) ? secrets.value(name) : undefined),
  }
}

async function openAdapterSession(
  input: ScenarioAttemptInput,
): Promise<TargetSession> {
  const sessionState = await sessionStateInput(input)
  return input.adapter.openSession({
    executionTargetProfile: input.executionTargetProfile,
    specification: input.specification,
    scenario: input.scenario,
    mode: input.mode,
    executionCache:
      input.authoredReplay?.replay ??
      (input.cacheEntry
        ? {
            adapterPayload: input.cacheEntry.adapterPayload,
            requiredVariables: input.cacheEntry.requiredVariables,
          }
        : undefined),
    scenarioTemplate: input.scenario.template,
    runtimeBindings: input.scenario.runtimeBindings,
    sessionState,
    secrets: sessionSecrets(input),
    signal: input.signal,
  })
}

/**
 * Opens the adapter session, wrapped so the runner executes API steps. A
 * Scenario of API steps only opens no adapter session: no browser, no device.
 */
async function openAttemptSession(
  input: ScenarioAttemptInput,
): Promise<TargetSession> {
  if (isApiOnlyScenario(input.scenario)) {
    return withApiSteps(undefined, apiStepSessionInput(input))
  }
  const session = await openAdapterSession(input)
  if (!input.scenario.steps.some(isApiStep)) return session
  if (session.executeScenario) {
    await session.close()
    throw new Error(
      'This execution target adapter runs whole Scenarios, so API steps cannot share a Scenario with its steps',
    )
  }
  return withApiSteps(session, apiStepSessionInput(input))
}

function hookContext(input: ScenarioAttemptInput): ScenarioHookContext {
  return {
    specification: input.specification,
    scenario: input.scenario,
    executionTargetProfile: input.executionTargetProfile,
    attempt: input.attempt,
    signal: input.signal,
  }
}

/** Runs teardown; a failure is recorded on the attempt, never its state. */
async function runAfterScenarioHook(
  input: ScenarioAttemptInput,
  progress: AttemptProgress,
  now: () => Date,
): Promise<void> {
  const hooks = input.scenarioHooks
  if (!hooks?.afterScenario) return
  try {
    await hooks.afterScenario({ ...hookContext(input), state: progress.state })
  } catch (error) {
    const bindings = redactionBindings(input)
    const rawMessage = errorMessage(error)
    progress.runtimeValueExposed ||= stringContainsBinding(rawMessage, bindings)
    progress.diagnostics.push(
      runnerDiagnostic(
        input,
        redactString(rawMessage, bindings),
        now().toISOString(),
      ),
    )
  }
}

function createStepRecorder(
  input: ScenarioAttemptInput,
  now: () => Date,
  emit: EmitAttemptEvent,
  steps: TestStepResult[],
): RecordStep {
  return async (stepIndex, startedAt, result) => {
    const finishedAt = now().toISOString()
    const timedResult: TestStepResult = {
      ...result,
      index: stepIndex,
      startedAt,
      finishedAt,
      durationMs: durationMs(startedAt, finishedAt),
    }
    steps.push(timedResult)
    await emit(
      {
        type: 'step-finished',
        result: timedResult,
        ...attemptIdentity(input, stepIndex),
      },
      finishedAt,
    )
  }
}

interface ExecuteOpenedAttemptInput {
  emit: EmitAttemptEvent
  events: RunEvent[]
  input: ScenarioAttemptInput
  now: () => Date
  progress: AttemptProgress
  scenarioStartedAt: string
  scenarioWallStartedAt: number
  session: TargetSession
}

async function startScenarioAttempt(
  input: ScenarioAttemptInput,
  emit: EmitAttemptEvent,
): Promise<string> {
  const started = await emit({
    type: 'scenario-started',
    ...attemptIdentity(input),
    planUse: input.authoredReplay?.planUse,
  })
  return started.occurredAt
}

async function executeOpenedAttempt(context: ExecuteOpenedAttemptInput) {
  const {
    emit,
    events,
    input,
    now,
    progress,
    scenarioStartedAt,
    scenarioWallStartedAt,
    session,
  } = context
  const steps: TestStepResult[] = []
  const recordStep = createStepRecorder(input, now, emit, steps)
  progress.state = input.signal?.aborted ? 'cancelled' : 'passed'
  progress.message = input.signal?.aborted
    ? 'Scenario cancelled before step execution started'
    : undefined
  const bindings = redactionBindings(input)
  const recordExecution = (
    stepIndex: number,
    startedAt: string,
    execution: StepExecution,
  ) =>
    recordStepExecution(
      { input, bindings, progress, recordStep },
      stepIndex,
      startedAt,
      execution,
    )
  const completion = await executeTargetSession(
    session,
    scenarioWallStartedAt,
    {
      input,
      bindings,
      progress,
      latestOccurredAt: () => events.at(-1)?.occurredAt ?? scenarioStartedAt,
      emit,
      recordExecution,
      recordStep,
    },
  )
  return { completion, steps }
}

export async function runScenarioAttempt(
  input: ScenarioAttemptInput,
): Promise<AttemptScenarioRun> {
  const now = input.now ?? (() => new Date())
  const scenarioWallStartedAt = Date.now()
  const events: RunEvent[] = []
  const emit = createAttemptEmitter(input, now, events)

  let completion: TargetSessionCompletion | undefined
  const progress = initialAttemptProgress()
  const scenarioStartedAt = await startScenarioAttempt(input, emit)

  const finish = async (
    state: TestResultState,
    steps: TestStepResult[],
    message?: string,
  ): Promise<AttemptScenarioRun> =>
    finishAttempt({
      input,
      now,
      scenarioStartedAt,
      events,
      completion,
      progress,
      emit,
      state,
      steps,
      message,
    })

  const initialOutcome = initialAttemptOutcome(input)
  if (initialOutcome)
    return finish(initialOutcome.state, [], initialOutcome.message)

  const finishAfterHooks = async (steps: TestStepResult[]) => {
    await runAfterScenarioHook(input, progress, now)
    return finish(progress.state, steps, progress.message)
  }

  try {
    await input.scenarioHooks?.beforeScenario?.(hookContext(input))
  } catch (error) {
    const bindings = redactionBindings(input)
    const occurredAt = now().toISOString()
    recordExecutionError(
      progress,
      error,
      bindings,
      input,
      occurredAt,
      input.signal,
    )
    return finishAfterHooks([])
  }

  let session: TargetSession
  try {
    session = await openAttemptSession(input)
  } catch (error) {
    const bindings = redactionBindings(input)
    recordExecutionError(
      progress,
      error,
      bindings,
      input,
      scenarioStartedAt,
      input.signal,
    )
    return finishAfterHooks([])
  }

  const executed = await executeOpenedAttempt({
    emit,
    events,
    input,
    now,
    progress,
    scenarioStartedAt,
    scenarioWallStartedAt,
    session,
  })
  completion = executed.completion

  return finishAfterHooks(executed.steps)
}
