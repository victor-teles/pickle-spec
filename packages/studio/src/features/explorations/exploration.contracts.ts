import type {
  ExplorationRecord,
  FindingConfirmationStatus,
} from '@pickle-spec/runner'
import type { StudioRunStreamEvent } from '../runs/run.contracts'

/** The latest confirmation run of one finding and what it showed. */
export interface StudioFindingConfirmation {
  findingId: string
  runId: string
  status: FindingConfirmationStatus
}

/** An exploration run's findings record and the confirmation runs so far. */
export interface StudioExploration {
  runId: string
  profileId: string
  record: ExplorationRecord
  confirmations: StudioFindingConfirmation[]
}

/** Starts a normal Test run of an unsaved proposal for one finding. */
export interface StudioFindingConfirmationRequest {
  runId: string
  findingId: string
  /** Project-relative path the proposal would be written to. */
  uri: string
  /** The reviewed, unsaved proposal source. */
  source: string
}

/**
 * Starts `pickle explore` from Studio. Each step makes up to two model calls,
 * so the request carries an explicit confirmation. There is no remote
 * override: only a local base URL can be explored from Studio.
 */
export interface StudioExplorationStartRequest {
  /** The person confirmed that the exploration calls the model. */
  confirm: true
  goal?: string
  profile?: string
  session?: string
  maxSteps: number
  timeoutMs: number
  /** Git ref for the changed-paths focus hint. */
  changedSince?: string
}

export type StudioExplorationStartRefusal = 'busy' | 'remote' | 'invalid'

export type StudioExplorationStart =
  | { kind: 'started'; id: string; done: Promise<unknown> }
  | {
      kind: 'refused'
      reason: StudioExplorationStartRefusal
      message: string
    }

export interface StudioExplorationGateway {
  read(runId: string): Promise<StudioExploration | undefined>
  /** The request text the Specification author receives for a finding. */
  proposalRequest(runId: string, findingId: string): Promise<string | undefined>
  /**
   * Starts an exploration through the CLI's code path and resolves once the
   * run exists. Cancel it like any Test run (`POST /api/runs/:id/cancel`).
   */
  start?(
    request: StudioExplorationStartRequest,
    onEvent: (event: StudioRunStreamEvent) => void,
  ): Promise<StudioExplorationStart>
}
