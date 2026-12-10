import type { SpecificationWorkspace } from '../features/documents/documents'
import type { StudioExecutionCacheGateway } from '../features/execution-cache/execution-cache.contracts'
import type { StudioExecutionPlanGateway } from '../features/execution-plans/execution-plan.contracts'
import type { StudioExplorationGateway } from '../features/explorations/exploration.contracts'
import type { StudioHistoryGateway } from '../features/history/history.contracts'
import type {
  StudioAuthoringGateway,
  StudioManagementGateway,
  StudioProject,
} from '../features/project/project.contracts'
import type { StudioRunGateway } from '../features/runs/run.contracts'
import type { StudioVisualBaselineGateway } from '../features/visual-baselines/visual-baseline.contracts'
import type { GitWorkspace } from './git'

export type * from '../features/execution-cache/execution-cache.contracts'
export type * from '../features/execution-plans/execution-plan.contracts'
export type * from '../features/explorations/exploration.contracts'
export type * from '../features/history/history.contracts'
export type * from '../features/project/project.contracts'
export type * from '../features/runs/run.contracts'
export type * from '../features/visual-baselines/visual-baseline.contracts'

export interface StudioOptions {
  project: StudioProject
  loadProject?: () => Promise<StudioProject> | StudioProject
  gateway?: StudioRunGateway
  history?: StudioHistoryGateway
  documents?: SpecificationWorkspace
  authoring?: StudioAuthoringGateway
  management?: StudioManagementGateway
  executionCache?: StudioExecutionCacheGateway
  executionPlans?: StudioExecutionPlanGateway
  /** Accepts a reviewed screenshot as a visual comparison baseline. */
  visualBaselines?: StudioVisualBaselineGateway
  /** Reads exploration findings and proposes Specifications for them. */
  explorations?: StudioExplorationGateway
  git?: GitWorkspace
  specificationGlobs?: string | readonly string[]
  language?: string
  hostname?: string
  allowRemoteAccess?: boolean
  port?: number
  token?: string
  open?: boolean
}

export interface StudioServer {
  url: string
  token: string
  stop(): void
}
