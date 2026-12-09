import type { ScenarioStep } from '@pickle-spec/spec'
import type {
  CacheOutcome,
  CacheWriteOutcome,
  ExecutionCacheUncacheableReason,
  ReplayHandoff,
  ReplayStopReason,
} from '../../execution-cache/execution-cache'
import type {
  ExecutionTargetProfile,
  FidelityPolicy,
} from './execution-target-types'
import type {
  ApplicationOutputEvidenceAvailability,
  DiagnosticEntry,
  EvidenceAvailability,
  ExecutionMode,
  ResolvedAction,
  TestArtifact,
  TestResultState,
  TraceEntry,
  TestRunSchemaVersion,
  VisualComparison,
} from './run-evidence-types'
import type { PlanUse } from '../../execution-plans/execution-plan-revision'
import type { ExplorationRecord } from './exploration-types'

export interface ScenarioIdentity {
  name: string
  id?: string
  examplesId?: string
  examplesRowId?: string
}

export interface TestStepResult {
  index: number
  startedAt: string
  finishedAt: string
  durationMs: number
  step: ScenarioStep
  state: TestResultState
  resolvedActions: ResolvedAction[]
  message?: string
  artifacts?: TestArtifact[]
  diagnostics?: DiagnosticEntry[]
  trace?: TraceEntry[]
  visual?: VisualComparison
}

export const scenarioSessionRoles = ['setup', 'dependent'] as const
export type ScenarioSessionRole = (typeof scenarioSessionRoles)[number]

export const scenarioSessionOutcomes = [
  'captured',
  'restored',
  'setup-failed',
  'not-captured',
] as const
export type ScenarioSessionOutcome = (typeof scenarioSessionOutcomes)[number]

/**
 * Session reuse recorded on a Scenario attempt. A setup attempt has
 * `role: 'setup'`; an attempt that re-ran setup because the captured session
 * expired also has `trigger: 'expired'`.
 */
export interface ScenarioAttemptSession {
  name: string
  role: ScenarioSessionRole
  outcome: ScenarioSessionOutcome
  trigger?: 'expired'
}

/**
 * Where and why Replay stopped (or was not used) for a Scenario attempt.
 * `stepIndex` is the 0-based index of the first step Replay did not
 * complete; it is absent when the whole cache entry was unusable.
 */
export interface ReplayStop {
  reason: ReplayStopReason
  stepIndex?: number
  handoff?: ReplayHandoff
}

/** An outcome step that did not run because the attempt stopped earlier. */
export interface RemainingOutcomeStep {
  index: number
  keyword: string
  text: string
}

/**
 * A repair that Adaptive mode produced after Replay stopped: the readable
 * operations of each changed step, cached versus repaired. It is shown for
 * review and is never the cached path until a person accepts it.
 */
export interface CacheRepair {
  steps: Array<{ index: number; cached: string[]; repaired: string[] }>
}

/**
 * Why an attempt failed when its state alone does not say: `cache-miss` when
 * a cache-only run found no usable entry, `budget-exceeded` when the attempt
 * hit its model budget.
 */
export const scenarioFailureKinds = ['cache-miss', 'budget-exceeded'] as const
export type ScenarioFailureKind = (typeof scenarioFailureKinds)[number]

export interface ScenarioAttempt {
  attempt: number
  startedAt: string
  finishedAt: string
  durationMs: number
  state: TestResultState
  steps: TestStepResult[]
  executionMode?: ExecutionMode
  cacheOutcome?: CacheOutcome
  inferenceCount?: number
  prefixStepCount?: number
  cacheUncacheableReason?: ExecutionCacheUncacheableReason
  failureKind?: ScenarioFailureKind
  message?: string
  fidelityPolicy?: FidelityPolicy
  evidenceAvailability: EvidenceAvailability[]
  applicationOutputAvailability?: ApplicationOutputEvidenceAvailability[]
  diagnostics?: DiagnosticEntry[]
  planUse?: PlanUse
  session?: ScenarioAttemptSession
  replayStop?: ReplayStop
  cacheWrite?: CacheWriteOutcome
  remainingOutcomeSteps?: RemainingOutcomeStep[]
  repair?: CacheRepair
  /** Findings record of a `pickle explore` attempt. */
  exploration?: ExplorationRecord
  /**
   * The repetition this attempt belongs to, from 1, when the Test run repeats
   * each Scenario (`pickle run --repeat-each`). Absent otherwise.
   */
  repetition?: number
}

export interface TestResult {
  schemaVersion: TestRunSchemaVersion
  specification: {
    name: string
    uri: string
  }
  scenario: ScenarioIdentity
  executionTargetProfile: ExecutionTargetProfile
  state: TestResultState
  startedAt: string
  finishedAt: string
  durationMs: number
  attempts: ScenarioAttempt[]
  flaky?: boolean
}

export function finalScenarioAttempt(result: TestResult): ScenarioAttempt {
  const attempt = result.attempts.at(-1)
  if (!attempt) {
    throw new Error('A Test result requires at least one Scenario attempt')
  }
  return attempt
}

/** True for an attempt of a setup Scenario. Shard merges de-duplicate on this. */
export function isSetupAttempt(attempt: ScenarioAttempt): boolean {
  return attempt.session?.role === 'setup'
}

/** True for a setup attempt that ran again because its session expired. */
export function isSessionRefreshAttempt(attempt: ScenarioAttempt): boolean {
  return attempt.session?.trigger === 'expired'
}

/**
 * A result is flaky when it passed after a non-passing, non-refresh attempt,
 * or, for a repeated Scenario, when it failed after a repetition passed.
 */
export function isFlakyResult(
  attempts: readonly ScenarioAttempt[],
  state: TestResultState,
): boolean {
  // Flaky means a passing result that needed a retry after a non-passing
  // attempt. Session refreshes are not retries, and a setup merged from
  // several shards can hold several passing attempts without being flaky.
  if (state === 'passed') {
    return attempts.some(
      (attempt) =>
        !isSessionRefreshAttempt(attempt) && attempt.state !== 'passed',
    )
  }
  // Repetitions stop at the first one that does not pass, so a passed
  // repetition before a failed final state means the outcomes differed.
  return (
    (state === 'failed' || state === 'infrastructure-error') &&
    attempts.some(
      (attempt) =>
        attempt.repetition !== undefined && attempt.state === 'passed',
    )
  )
}
