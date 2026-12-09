import type { MobileLiveViewportUpdate } from '@pickle-spec/mobile'
import type {
  AuthoredReplayExecution,
  EvidencePersistencePolicy,
  RunEvent,
  ScenarioRun,
  ScheduledTestResult,
  StepGate,
  TestResult,
  TestRunExploration,
  TestRunManifest,
} from '@pickle-spec/runner'
import type { SelectionOptions } from '@pickle-spec/spec'
import type {
  VisualSnapshotMode,
  WebAdapterOptions,
  WebLiveViewportUpdate,
} from '@pickle-spec/web'
import type { PickleConfig } from '../../configuration/config'
import type { LiveApplicationDiagnostic } from '../application-diagnostics'
import type { ApplicationOutputOptions } from '../application-output'
import type { CacheMode } from '../../execution-cache/project-cache'
import type { InlineSpecification } from './inputs'

export type ProjectLiveViewportUpdate =
  | WebLiveViewportUpdate
  | MobileLiveViewportUpdate

export interface ProjectRunOptions {
  pattern?: string
  extensionsPath?: string
  suite?: string
  profiles?: string[]
  selection?: SelectionOptions
  retries?: number
  concurrency?: number
  language?: string
  scenarioTimeoutMs?: number
  stepTimeoutMs?: number
  reuseServer?: boolean
  headed?: boolean
  screenshotMode?: NonNullable<WebAdapterOptions['screenshots']>['mode']
  applicationRevision?: string
  rerunId?: string
  scenarioIds?: string[]
  /** Project-relative Specification files to select from; watch mode narrows to changed files. */
  specificationUris?: readonly string[]
  failures?: boolean
  fast?: boolean
  refreshCache?: boolean
  cacheOnly?: boolean
  /** `--cache-mode`; without it, see `defaultCacheMode`. */
  cacheMode?: CacheMode
  applicationOutput?: ApplicationOutputOptions
  evidencePersistence?: EvidencePersistencePolicy
  /** Visual comparison mode; defaults to `compare`. */
  snapshots?: VisualSnapshotMode
  /** Unsaved Specification sources added to discovery for this run only. */
  inlineSpecifications?: readonly InlineSpecification[]
  /** Marks a finding confirmation run; see `TestRunExploration`. */
  exploration?: TestRunExploration
  /** Stop scheduling after this many failed results (`--max-failures`). */
  maxFailures?: number
  /** Run each selected Scenario up to this many times (`--repeat-each`). */
  repeatEach?: number
}

export type ProjectRunResult = {
  runs: ScenarioRun[]
  manifest: TestRunManifest
  /** Redacted teardown hook failures; they never change result states. */
  warnings?: readonly string[]
}

export interface StartedProjectRun {
  id: string
  done: Promise<ProjectRunResult>
}

export type StartProjectRunInput = {
  root: string
  config: PickleConfig
  options?: ProjectRunOptions
  signal?: AbortSignal
  onEvent?: (event: RunEvent) => void | Promise<void>
  onApplicationDiagnostic?: (event: LiveApplicationDiagnostic) => void
  onLiveViewport?: (update: ProjectLiveViewportUpdate) => void
  onSchedule?: (
    schedule: readonly ScheduledTestResult[],
  ) => void | Promise<void>
  onResult?: (result: TestResult) => void | Promise<void>
  onRunCreated?: (runId: string) => void | Promise<void>
  /** Holds each step until it may start (`--step`, Studio pause). */
  stepGate?: StepGate
  executionPlanValidation?: {
    authoredReplay: AuthoredReplayExecution
  }
}
