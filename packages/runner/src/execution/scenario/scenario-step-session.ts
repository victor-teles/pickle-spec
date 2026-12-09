import type { ScenarioStep } from '@pickle-spec/spec'
import {
  cachedStepPrefixFrom,
  evaluationAt,
  type GapCursor,
  gapCursor,
  reseatGap,
} from '../../execution-cache/cached-step-prefix'
import type {
  ActionEvidence,
  ActionEvidenceInput,
  ExecutionCachePolicy,
  ScenarioAttemptInput,
  StepEvaluation,
  StepExecution,
  StepHandoff,
  StepTargetSession,
} from '../run-scenario-types'
import { executeWithDeadline, stepDeadline } from './scenario-deadlines'
import { recordExecutionError } from './scenario-diagnostics'
import {
  attemptIdentity,
  type AttemptProgress,
  type SessionExecutionContext,
} from './scenario-execution-context'
import { publicActionEvidence, templateStepAt } from './scenario-runtime'

async function executeEvaluatedStep(input: {
  session: StepTargetSession
  scenarioStartedAt: number
  context: SessionExecutionContext
  stepIndex: number
  step: ScenarioStep
  templateStep: ScenarioStep
  evaluation: StepEvaluation
  startedAt: string
  recordAction: (input: ActionEvidenceInput) => Promise<ActionEvidence>
  handoff?: StepHandoff
}): Promise<StepExecution | undefined> {
  const { bindings, progress, recordStep } = input.context
  try {
    const deadline = stepDeadline(
      input.context.input.timeout,
      input.scenarioStartedAt,
    )
    return await executeWithDeadline(
      (operationSignal) =>
        input.session.executeStep(input.step, operationSignal, {
          stepIndex: input.stepIndex,
          templateStep: input.templateStep,
          runtimeBindings: input.context.input.scenario.runtimeBindings ?? [],
          evaluation: input.evaluation,
          recordAction: input.recordAction,
          handoff: input.handoff,
        }),
      input.context.input.signal,
      deadline.timeoutMs,
      deadline.timeoutMessage,
    )
  } catch (error) {
    recordExecutionError(
      progress,
      error,
      bindings,
      input.context.input,
      input.startedAt,
      input.context.input.signal,
      input.stepIndex,
    )
    await recordStep(input.stepIndex, input.startedAt, {
      step: input.templateStep,
      state: progress.state,
      resolvedActions: [],
      message: progress.message,
    })
    return undefined
  }
}

function gherkinSourceEvidence(
  input: ScenarioAttemptInput,
  stepIndex: number,
): ActionEvidence['source'] {
  const step = templateStepAt(input.scenario, stepIndex)
  return {
    uri: input.specification.source.uri,
    language: input.specification.source.language,
    line: step.source?.line,
    column: step.source?.column,
    excerpt: step.source?.excerpt ?? `${step.keyword} ${step.text}`.trim(),
  }
}

function createActionRecorder(
  context: SessionExecutionContext,
  stepIndex: number,
): (input: ActionEvidenceInput) => Promise<ActionEvidence> {
  let ordinal = 0
  return async (input) => {
    const actionOrdinal = ordinal++
    const action = publicActionEvidence(
      input,
      {
        id: `step-${stepIndex + 1}-action-${actionOrdinal + 1}`,
        ordinal: actionOrdinal,
        source: gherkinSourceEvidence(context.input, stepIndex),
      },
      context.bindings,
    )
    const emitted = await context.emit(
      {
        type: 'action-finished',
        action,
        ...attemptIdentity(context.input, stepIndex),
      },
      action.finishedAt,
    )
    return emitted.type === 'action-finished' ? emitted.action : action
  }
}

type GapStepInput = Omit<
  Parameters<typeof executeEvaluatedStep>[0],
  'evaluation' | 'handoff'
>

function replayedStepTexts(
  context: SessionExecutionContext,
  stepIndex: number,
): string[] {
  return context.input.scenario.steps
    .slice(0, stepIndex)
    .map((step) => `${step.keyword.trim()} ${step.text}`)
}

/** Records a planned hand-off where a shorter cached prefix ends. */
function recordGapStop(
  progress: AttemptProgress,
  stepIndex: number,
  prefixStepCount: number,
): void {
  if (progress.replayStop || prefixStepCount === 0) return
  if (stepIndex !== prefixStepCount) return
  progress.replayStop = { reason: 'gap', stepIndex, handoff: 'resumed' }
}

/**
 * Decides how Adaptive mode takes over a diverged Replay step. `cache-only`
 * never hands off; `restart` ends the attempt so the runner re-runs the
 * Scenario in a fresh session; otherwise the same step re-runs on the
 * current page, told which steps Replay already completed.
 */
async function handOffDivergedStep(input: {
  stepInput: GapStepInput
  execution: StepExecution
  cursor: GapCursor
  cachePolicy: ExecutionCachePolicy
}): Promise<{ cursor: GapCursor; execution: StepExecution | undefined }> {
  const { cachePolicy, cursor, execution, stepInput } = input
  const { progress } = stepInput.context
  const stepIndex = stepInput.stepIndex
  const reason = execution.replayStopReason ?? 'action-failed'
  if (cachePolicy === 'cache-only') {
    progress.replayStop ??= { reason, stepIndex, handoff: 'none' }
    return { cursor, execution }
  }
  if (execution.replayHandoff === 'restart') {
    progress.replayStop ??= { reason, stepIndex, handoff: 'restarted' }
    return { cursor, execution }
  }
  progress.replayStop ??= { reason, stepIndex, handoff: 'resumed' }
  progress.adaptiveEvaluated = true
  return {
    cursor: reseatGap(cursor, stepIndex),
    execution: await executeEvaluatedStep({
      ...stepInput,
      evaluation: 'adaptive',
      handoff: {
        reason,
        replayedSteps: replayedStepTexts(stepInput.context, stepIndex),
      },
    }),
  }
}

async function advanceGapStep(input: {
  session: StepTargetSession
  scenarioStartedAt: number
  context: SessionExecutionContext
  stepIndex: number
  step: ScenarioStep
  cursor: GapCursor
  cachePolicy: ExecutionCachePolicy
  prefixStepCount: number
}): Promise<{ cursor: GapCursor; stop: boolean }> {
  const { context, stepIndex } = input
  const { emit, input: attempt, progress, recordExecution } = context
  if (attempt.signal?.aborted) {
    progress.state = 'cancelled'
    progress.message = 'Scenario cancelled before the next step started'
    return { cursor: input.cursor, stop: true }
  }
  const templateStep = templateStepAt(attempt.scenario, stepIndex)
  const started = await emit({
    type: 'step-started',
    step: templateStep,
    ...attemptIdentity(attempt, stepIndex),
  })
  const evaluation = evaluationAt(input.cursor, stepIndex)
  if (evaluation === 'adaptive') {
    progress.adaptiveEvaluated = true
    recordGapStop(progress, stepIndex, input.prefixStepCount)
  }
  const stepInput: GapStepInput = {
    session: input.session,
    scenarioStartedAt: input.scenarioStartedAt,
    context,
    stepIndex,
    step: input.step,
    templateStep,
    startedAt: started.occurredAt,
    recordAction: createActionRecorder(context, stepIndex),
  }
  let execution = await executeEvaluatedStep({ ...stepInput, evaluation })
  if (!execution) return { cursor: input.cursor, stop: true }
  let cursor = input.cursor
  if (evaluation === 'replay' && execution.replayDiverged) {
    const handedOff = await handOffDivergedStep({
      stepInput,
      execution,
      cursor,
      cachePolicy: input.cachePolicy,
    })
    cursor = handedOff.cursor
    if (!handedOff.execution) return { cursor, stop: true }
    execution = handedOff.execution
  }
  const recorded = await recordExecution(
    stepIndex,
    started.occurredAt,
    execution,
  )
  return { cursor, stop: !recorded }
}

/**
 * Waits at the step gate before a step starts and returns the time spent
 * waiting, so the Scenario deadline excludes it.
 */
async function waitAtStepGate(
  context: SessionExecutionContext,
  stepIndex: number,
  step: ScenarioStep,
): Promise<number> {
  const { input } = context
  if (!input.stepGate) return 0
  const startedAt = Date.now()
  await input.stepGate.beforeStep(
    {
      specificationUri: input.specification.source.uri,
      scenarioName: input.scenario.name,
      executionTargetProfileId: input.executionTargetProfile.id,
      attempt: input.attempt,
      stepIndex,
      stepCount: input.scenario.steps.length,
      stepText: `${step.keyword.trim()} ${step.text}`,
    },
    input.signal,
  )
  return Date.now() - startedAt
}

export async function executeStepSession(
  session: StepTargetSession,
  wallStartedAt: number,
  context: SessionExecutionContext,
): Promise<void> {
  const { input, progress } = context
  const adapter = input.adapter.executionCache
  const prefix =
    input.cacheEntry && adapter
      ? cachedStepPrefixFrom(
          input.cacheEntry,
          input.scenario.steps.length,
          adapter,
        )
      : undefined
  let cursor = gapCursor(prefix)
  const cachePolicy = input.cachePolicy ?? 'prefer-cache'
  let scenarioStartedAt = wallStartedAt
  for (const [stepIndex, step] of input.scenario.steps.entries()) {
    scenarioStartedAt += await waitAtStepGate(
      context,
      stepIndex,
      templateStepAt(input.scenario, stepIndex),
    )
    const advanced = await advanceGapStep({
      session,
      scenarioStartedAt,
      context,
      stepIndex,
      step,
      cursor,
      cachePolicy,
      prefixStepCount: prefix?.stepCount ?? 0,
    })
    cursor = advanced.cursor
    if (advanced.stop) break
  }
  progress.replayedStepCount = cursor.replayUntil
}
