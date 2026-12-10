import type { ScenarioStep } from '@pickle-spec/spec'
import type {
  ExecutionCacheKey,
  ExecutionCacheUncacheableReason,
  ReplayStopReason,
} from '../../execution-cache/execution-cache'
import type { ExecutionTargetProfile } from './execution-target-types'
import type { TestRunExploration } from './exploration-types'
import type { PlanUse } from '../../execution-plans/execution-plan-revision'
import type {
  ActionEvidence,
  SharedEvidenceObservation,
  TestRunSchemaVersion,
} from './run-evidence-types'
import type {
  ScenarioAttempt,
  TestResult,
  TestStepResult,
} from './test-result-types'

interface RunEventEnvelope {
  schemaVersion: TestRunSchemaVersion
  sequence: number
  occurredAt: string
}

/** One shard of a sharded Test run: `index` of `total`, both 1-based. */
export interface TestRunShard {
  index: number
  total: number
}

export interface RunEventScope {
  scenarioId: string
  examplesRowId?: string
  executionTargetProfileId: string
  attempt: number
  stepIndex?: number
}

type RunEventWithObservations<Event extends { type: string }> = Event & {
  observations?: SharedEvidenceObservation[]
}

export type RunEventPayload =
  | RunEventWithObservations<{
      type: 'run-started'
      run: {
        id: string
        startedAt: string
        sourceRunId?: string
        suite?: string
        applicationRevision?: string
        evidencePersistence?: 'off' | 'on-failure' | 'always'
        shard?: TestRunShard
        mergedFrom?: string[]
        /** Set on exploration and finding confirmation runs. */
        exploration?: TestRunExploration
      }
    }>
  | RunEventWithObservations<{
      type: 'scenario-started'
      scenario: TestResult['scenario']
      executionTargetProfile: ExecutionTargetProfile
      scope: RunEventScope
      planUse?: PlanUse
    }>
  | RunEventWithObservations<{
      type: 'step-started'
      step: ScenarioStep
      scenario: TestResult['scenario']
      executionTargetProfile: ExecutionTargetProfile
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'step-finished'
      result: TestStepResult
      scenario: TestResult['scenario']
      executionTargetProfile: ExecutionTargetProfile
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'action-finished'
      action: ActionEvidence
      scenario: TestResult['scenario']
      executionTargetProfile: ExecutionTargetProfile
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'cache-hit'
      cacheKey: ExecutionCacheKey
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'cache-miss'
      cacheKey: ExecutionCacheKey
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'cache-refresh'
      cacheKey: ExecutionCacheKey
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'replay-diverged'
      cacheKey: ExecutionCacheKey
      scope: RunEventScope
      /** Absent in runs recorded before reasons existed. */
      reason?: ReplayStopReason
    }>
  | RunEventWithObservations<{
      type: 'adaptive-fallback-started'
      cacheKey: ExecutionCacheKey
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'cache-written'
      cacheKey: ExecutionCacheKey
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'cache-uncacheable'
      reason: ExecutionCacheUncacheableReason
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'inference-count-updated'
      inferenceCount: number
      scope: RunEventScope
    }>
  | RunEventWithObservations<{
      type: 'scenario-finished'
      specification: TestResult['specification']
      scenario: TestResult['scenario']
      executionTargetProfile: ExecutionTargetProfile
      scope: RunEventScope
      attempt: ScenarioAttempt
      scheduleIndex?: number
    }>

export type RunEvent = RunEventEnvelope & RunEventPayload
