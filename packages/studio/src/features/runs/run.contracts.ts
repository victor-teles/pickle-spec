import type {
  DiagnosticEntry,
  RunEvent,
  ScheduledTestResult,
  TestRunManifest,
} from '@pickle-spec/runner'
import type { StudioLiveViewportEvent } from './live-viewport'
import type { StudioPlanValidationRequest } from '../execution-plans/execution-plan.contracts'
import type { StudioFindingConfirmationRequest } from '../explorations/exploration.contracts'

export interface StudioRunRequest {
  planValidation?: StudioPlanValidationRequest
  /** Runs an unsaved proposal for an exploration finding; writes nothing. */
  confirmFinding?: StudioFindingConfirmationRequest
  suite?: string
  profiles?: readonly string[]
  paths?: readonly string[]
  scenarioName?: string
  scenarioId?: string
  rerunId?: string
  failures?: boolean
  refreshCache?: boolean
  cacheOnly?: boolean
}

/** "Pause after step": whether the run holds steps, and how many wait. */
export interface StudioRunPauseState {
  paused: boolean
  waitingSteps: number
}

export interface StudioRunSnapshot {
  id: string
  events: RunEvent[]
  manifest?: TestRunManifest
  schedule?: readonly ScheduledTestResult[]
  /** The latest pause state of an active run; never persisted. */
  pause?: StudioRunPauseState
}

export type StudioLiveDiagnosticEvent = {
  type: 'diagnostic-recorded'
  profileId: string
  scope?: Extract<RunEvent, { type: 'scenario-started' }>['scope']
  diagnostic: DiagnosticEntry
}

export type StudioRunStreamEvent =
  | RunEvent
  | StudioLiveViewportEvent
  | StudioLiveDiagnosticEvent
  | { type: 'run-scheduled'; schedule: readonly ScheduledTestResult[] }
  | { type: 'run-pause-changed'; pause: StudioRunPauseState }
  | { type: 'run-finished'; run: { id: string } }

export interface StudioRunGateway {
  start(
    request: StudioRunRequest | undefined,
    onEvent: (event: StudioRunStreamEvent) => void,
  ): Promise<{ id: string; done: Promise<unknown> }>
  snapshot(id: string): Promise<StudioRunSnapshot>
  cancel(id: string): Promise<void>
  /** Holds the run before its next step; false when the run is not active. */
  pause?(id: string): Promise<boolean>
  /** Releases a paused run; false when the run is not active. */
  resume?(id: string): Promise<boolean>
}
