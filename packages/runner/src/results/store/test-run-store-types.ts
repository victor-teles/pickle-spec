import type {
  ExecutionMode,
  RunEvent,
  RunEventPayload,
  TestResult,
  TestResultState,
  TestRunSchemaVersion,
  TestRunShard,
} from '../../execution/run-scenario'
import type { TestRunExploration } from '../../execution/contracts/exploration-types'
import type { CacheOutcome } from '../../execution-cache/execution-cache'
import type {
  ArtifactCapturePolicy,
  EvidencePersistencePolicy,
} from './test-run-evidence'

export interface TestRunStoreOptions {
  root: string
  pickleHome?: string
  createId?: () => string
  now?: () => Date
  evidencePersistence?: EvidencePersistencePolicy
  evidencePersistenceByProfile?: Readonly<
    Record<string, EvidencePersistencePolicy>
  >
  artifactCapture?: ArtifactCapturePolicy
}

export interface TestRunManifest {
  schemaVersion: TestRunSchemaVersion
  id: string
  startedAt: string
  finishedAt?: string
  sourceRunId?: string
  suite?: string
  applicationRevision?: string
  /** Shard coordinates recorded by `pickle run --shard`. */
  shard?: TestRunShard
  /** Source Test run IDs recorded by `pickle merge`. */
  mergedFrom?: string[]
  /** Set on exploration and finding confirmation runs; health metrics exclude them. */
  exploration?: TestRunExploration
  state: TestResultState
  results: TestResult[]
}

export interface CreateTestRunOptions {
  sourceRunId?: string
  suite?: string
  applicationRevision?: string
  evidencePersistence?: EvidencePersistencePolicy
  shard?: TestRunShard
  mergedFrom?: string[]
  exploration?: TestRunExploration
}

export interface TestRunSummary {
  id: string
  startedAt: string
  finishedAt?: string
  sourceRunId?: string
  suite?: string
  executionTargetProfileIds: string[]
  specificationUris: string[]
  applicationRevision?: string
  durationMs?: number
  state: TestResultState
  resultCount: number
  executionModes?: ExecutionMode[]
  cacheOutcomes?: CacheOutcome[]
  inferenceCount?: number
  /** Set on exploration and finding confirmation runs; health metrics exclude them. */
  exploration?: TestRunExploration
}

export interface PersistedTestRun {
  id: string
  append(event: RunEvent | RunEventPayload): Promise<RunEvent>
  events(): Promise<RunEvent[]>
  materialize(input?: {
    finished?: boolean
    state?: TestResultState
  }): Promise<TestRunManifest>
}

export interface RetentionPolicy {
  maxAgeMs?: number
  maxBytes?: number
}

export interface RetentionResult {
  removed: string[]
  beforeBytes: number
  afterBytes: number
}

export interface TestRunStorageInspection {
  totalBytes: number
  warningThresholdBytes: number
  warning: boolean
  pinnedRunIds: string[]
}

export interface TestRunStore {
  create(options?: CreateTestRunOptions): Promise<PersistedTestRun>
  open(id: string): Promise<PersistedTestRun>
  list(): Promise<TestRunSummary[]>
  rebuildIndex(): Promise<void>
  inspectStorage(): Promise<TestRunStorageInspection>
  pin(id: string): Promise<void>
  unpin(id: string): Promise<void>
  applyRetention(policy?: RetentionPolicy): Promise<RetentionResult>
}
