import type { Scenario, Specification } from '@pickle-spec/spec'
import type {
  ExecutionCacheEnvelope,
  ExecutionCacheStore,
} from '../execution-cache/execution-cache'
import type {
  ReplayCacheInput,
  ExecutionTargetAdapter,
  ExecutionTargetProfile,
  SecretValues,
  SessionStateValue,
  TargetSessionCompletion,
} from './contracts/execution-target-types'
import type { RunEvent } from './contracts/run-event-types'
import type {
  ExecutionMode,
  TestResultState,
} from './contracts/run-evidence-types'
import type { PlanUse } from '../execution-plans/execution-plan-revision'
import type { ScenarioAttempt, TestResult } from './contracts/test-result-types'
import type { StepGate } from './step-gate'

export * from './contracts/execution-target-types'
export * from './contracts/exploration-types'
export * from './contracts/run-event-types'
export * from './contracts/run-evidence-types'
export * from './contracts/test-result-types'

export interface ScenarioRun {
  events: RunEvent[]
  result: TestResult
}

export interface RetryPolicy {
  infrastructureErrors: number
  functionalFailures?: number
}

export interface ExecutionTimeouts {
  stepMs?: number
  scenarioMs?: number
}

export interface ExecutionPolicy {
  retry?: RetryPolicy
  timeout?: ExecutionTimeouts
}

export type ExecutionCachePolicy = 'prefer-cache' | 'refresh' | 'cache-only'

export interface ScenarioExecutionCache {
  store: ExecutionCacheStore
  projectKey: string
  sourceRunId: string
}

export interface AuthoredReplayExecution {
  replay: ReplayCacheInput
  planUse: PlanUse
}

/** Session reuse for one scheduled Scenario, supplied by `runScenarios`. */
export type ScenarioSessionInput =
  | {
      role: 'setup'
      name: string
      /** Receives the captured state after the setup steps passed. */
      capture(state: SessionStateValue): Promise<void>
      trigger?: 'expired'
    }
  | {
      role: 'dependent'
      name: string
      /** Decrypts the captured state for one attempt. */
      restore(): Promise<SessionStateValue>
    }

/** Where API steps resolve relative URLs and schema files for one Scenario. */
export interface ScenarioApiOptions {
  /** Directory that Specification URIs are relative to. Defaults to the working directory. */
  projectRoot: string
  /** Base URL of the execution target profile for relative request URLs. */
  baseUrl?: string
}

/** One Scenario attempt, as its setup and teardown hooks see it. */
export interface ScenarioHookContext {
  specification: Specification
  scenario: Scenario
  executionTargetProfile: ExecutionTargetProfile
  attempt: number
  signal?: AbortSignal
}

/**
 * Setup and teardown around every Scenario attempt that starts, supplied by
 * the caller. A `beforeScenario` error makes the attempt an infrastructure
 * error without opening a session. `afterScenario` runs after every started
 * attempt, even a failed one; its error becomes a diagnostic on the attempt
 * and keeps the attempt's own state.
 */
export interface ScenarioHooks {
  beforeScenario?(context: ScenarioHookContext): Promise<void>
  afterScenario?(
    context: ScenarioHookContext & { state: TestResultState },
  ): Promise<void>
}

export interface RunScenarioInput extends ExecutionPolicy {
  specification: Specification
  scenario: Scenario
  executionTargetProfile: ExecutionTargetProfile
  adapter: ExecutionTargetAdapter
  executionCache?: ScenarioExecutionCache
  authoredReplay?: AuthoredReplayExecution
  projectKey?: string
  cachePolicy?: ExecutionCachePolicy
  applicationRevision?: string
  session?: ScenarioSessionInput
  secrets?: SecretValues
  api?: ScenarioApiOptions
  /** Holds each step until it may start; see `StepGate`. */
  stepGate?: StepGate
  scenarioHooks?: ScenarioHooks
  now?: () => Date
  signal?: AbortSignal
  onEvent?: (event: RunEvent) => void | Promise<void>
}

export interface ScenarioAttemptInput extends RunScenarioInput {
  mode: ExecutionMode
  attempt: number
  cacheEntry?: ExecutionCacheEnvelope
}

export interface AttemptScenarioRun extends ScenarioRun {
  attempt: ScenarioAttempt
  completion?: TargetSessionCompletion
  replayDiverged: boolean
  runtimeValueExposed: boolean
  replayedStepCount: number
  adaptiveEvaluated: boolean
}
