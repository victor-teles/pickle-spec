import type {
  Scenario,
  ScenarioStep,
  ScenarioTemplate,
  ScenarioVariableBinding,
  Specification,
} from '@pickle-spec/spec'
import type {
  ExecutionCacheAdapter,
  ExecutionCacheUncacheableReason,
  ReplayStopReason,
} from '../../execution-cache/execution-cache'
import type {
  ActionEvidence,
  ActionEvidenceInput,
  DiagnosticEntry,
  EvidenceAvailability,
  ExecutionMode,
  ResolvedAction,
  TestArtifact,
  TestResultState,
  TraceEntry,
  VisualComparison,
} from './run-evidence-types'
import type { z } from 'zod'

export interface ExecutionTargetProfile {
  id: string
  adapter?: string
  capabilities?: readonly string[]
}

export interface StepExecution {
  state: TestResultState
  resolvedActions: ResolvedAction[]
  replayDiverged?: boolean
  /** Why Replay could not continue at this step. Set with `replayDiverged`. */
  replayStopReason?: ReplayStopReason
  /**
   * How Adaptive mode may take over a diverged step: `resume` re-runs this
   * step on the current page (default for step sessions); `restart` ends the
   * attempt so the Scenario re-runs in a fresh Adaptive session. Use
   * `restart` when part of the step already changed application state.
   */
  replayHandoff?: 'resume' | 'restart'
  message?: string
  artifacts?: TestArtifact[]
  evidenceAvailability?: EvidenceAvailability[]
  diagnostics?: DiagnosticEntry[]
  trace?: TraceEntry[]
  /** Set by a visual comparison step. */
  visual?: VisualComparison
}

export type StepEvaluation = 'replay' | 'adaptive'

export interface StepExecutionContext {
  stepIndex: number
  templateStep: ScenarioStep
  runtimeBindings: readonly ScenarioVariableBinding[]
  evaluation?: StepEvaluation
  recordAction?: (input: ActionEvidenceInput) => Promise<ActionEvidence>
  /**
   * Present only on the step that Adaptive mode takes over after Replay
   * stopped there: the reason and the Gherkin steps Replay already completed
   * on the current page, in order. Step text keeps secret handles as names.
   */
  handoff?: StepHandoff
}

export interface StepHandoff {
  reason: ReplayStopReason
  replayedSteps: readonly string[]
}

export type TargetSessionReplayRepresentation =
  | {
      cacheable: true
      adapterPayload: z.core.util.JSONType
      requiredVariables: readonly string[]
    }
  | {
      cacheable: false
      reason: ExecutionCacheUncacheableReason
    }

export interface TargetSessionCompletion {
  inferenceCount: number
  evaluationModel?: string
  replayRepresentation?: TargetSessionReplayRepresentation
}

export interface ScenarioExecution {
  stepExecutions: StepExecution[]
  replayDiverged?: boolean
}

interface TargetSessionLifecycle {
  complete?(): Promise<TargetSessionCompletion>
  /**
   * Returns adapter-private session state (for example cookies and storage)
   * after a setup Scenario passed. Called before `close()` only when the
   * session was opened with `sessionState.capture`.
   */
  captureSessionState?(): Promise<SessionStateValue>
  close(): Promise<void>
}

export interface StepTargetSession extends TargetSessionLifecycle {
  executeStep(
    step: ScenarioStep,
    signal?: AbortSignal,
    context?: StepExecutionContext,
  ): Promise<StepExecution>
  executeScenario?: never
}

export interface ScenarioTargetSession extends TargetSessionLifecycle {
  executeStep?: never
  executeScenario(signal?: AbortSignal): Promise<ScenarioExecution>
}

export type TargetSession = StepTargetSession | ScenarioTargetSession

export interface ReplayCacheInput {
  adapterPayload: z.core.util.JSONType
  requiredVariables: readonly string[]
}

/** Adapter-private, JSON-serializable state captured by a setup Scenario. */
export type SessionStateValue = z.core.util.JSONType

export interface OpenSessionStateInput {
  /** Session name from `@pickle:setup:<name>` or `@pickle:session:<name>`. */
  name: string
  /** Decrypted state to apply before the first step of a dependent Scenario. */
  restore?: SessionStateValue
  /** Whether the setup Scenario's state will be captured after it passes. */
  capture?: boolean
}

/**
 * Run-scoped secret values for `<secret:NAME>` handles. Values must be used
 * only at the moment of a deterministic input action; never log or persist them.
 */
export interface SecretValues {
  names: readonly string[]
  value(name: string): string | undefined
}

export interface SessionStateDescription {
  /** True when the state holds no cookie and no stored item. */
  empty: boolean
  /** Latest expiry of the captured credentials, when every credential expires. */
  expiresAt?: number
}

export interface OpenSessionInput {
  executionTargetProfile: ExecutionTargetProfile
  specification: Specification
  scenario: Scenario
  mode?: ExecutionMode
  executionCache?: ReplayCacheInput
  scenarioTemplate?: ScenarioTemplate
  runtimeBindings?: readonly ScenarioVariableBinding[]
  sessionState?: OpenSessionStateInput
  secrets?: SecretValues
  signal?: AbortSignal
}

export interface FidelityPolicy {
  profile: 'default' | 'fast'
  tradeOffs: readonly string[]
}

export interface ExecutionTargetAdapter<
  Session extends TargetSession = TargetSession,
> {
  capabilities?: readonly string[]
  executionCache?: ExecutionCacheAdapter
  fidelityPolicy?: FidelityPolicy
  /** Whether setup Scenarios can capture state and dependents can restore it. */
  supportsSessionState?: boolean
  /** Whether `<secret:NAME>` handles are executed without reaching the model. */
  supportsSecretHandles?: boolean
  /** Whether visual comparison steps run deterministically on this adapter. */
  supportsVisualComparison?: boolean
  /**
   * Whether API steps may share a Scenario with this adapter's steps. The
   * runner executes API steps itself, so the adapter must run step sessions.
   * Scenarios made only of API steps run on every adapter without a session.
   */
  supportsApiSteps?: boolean
  /** Describes captured state so expired or empty sessions re-run setup. */
  describeSessionState?(state: SessionStateValue): SessionStateDescription
  openSession(input: OpenSessionInput): Promise<Session>
  dispose?(): Promise<void>
}

export type StepExecutionTargetAdapter =
  ExecutionTargetAdapter<StepTargetSession>
