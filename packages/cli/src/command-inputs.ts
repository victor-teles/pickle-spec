import type {
  EvidencePersistencePolicy,
  TestRunExportRequest,
} from '@pickle-spec/runner'
import type { SelectionOptions } from '@pickle-spec/spec'
import type { VisualSnapshotMode, WebAdapterOptions } from '@pickle-spec/web'
import type { AgentClient } from './agents/agent-setup'
import type { CiProvider } from './configuration/ci-workflow'
import type { CacheMode } from './execution-cache/project-cache'
import type { ApplicationOutputOptions } from './run/application-output'
import type { InitAdapter } from './configuration/project-init'
import type { RunReporterName } from './run/run-reporter'

export interface RunCommandInput {
  pattern?: string
  configPath?: string
  extensionsPath?: string
  suite?: string
  profiles?: string[]
  selection: SelectionOptions
  retries?: number
  concurrency?: number
  language?: string
  scenarioTimeoutMs?: number
  stepTimeoutMs?: number
  reuseServer?: boolean
  headed?: boolean
  screenshotMode?: NonNullable<WebAdapterOptions['screenshots']>['mode']
  applicationRevision?: string
  outputs?: TestRunExportRequest[]
  force?: boolean
  allArtifacts?: boolean
  rerunId?: string
  failures?: boolean
  fast?: boolean
  refreshCache?: boolean
  cacheOnly?: boolean
  cacheMode?: CacheMode
  reporter?: RunReporterName
  applicationOutput?: ApplicationOutputOptions
  evidencePersistence?: EvidencePersistencePolicy
  watch?: boolean
  /** `update` from --update-snapshots, `ignore` from --ignore-snapshots. */
  snapshots?: Exclude<VisualSnapshotMode, 'compare'>
  /** Git ref: select Specifications changed since it. */
  changedSince?: string
  /** Rerun the failures of the latest finished Test run. */
  lastFailed?: boolean
  /** Stop scheduling after this many failed results. */
  maxFailures?: number
  /** Run each selected Scenario up to this many times. */
  repeatEach?: number
  /** Pause before each step and ask whether to continue (`--step`). */
  step?: boolean
}

export interface StudioCommandInput {
  configPath?: string
  extensionsPath?: string
  remoteHost?: string
  open: boolean
  port?: number
}

export interface InitCommandInput {
  yes: boolean
  url?: string
  model?: string
  adapter: InitAdapter
  ci?: CiProvider
  agent?: AgentClient
}

export interface ProjectCommandInput {
  configPath?: string
  extensionsPath?: string
}

export interface MigrateCommandInput {
  configPath?: string
  yes?: boolean
}

export interface CompareCommandInput {
  baselineId: string
  candidateId: string
}

export interface ImportCommandInput {
  archivePath: string
}

export interface ExportCommandInput {
  runId: string
  outputs: TestRunExportRequest[]
  allArtifacts: boolean
  force: boolean
}

export const mobilePlatforms = ['android', 'ios'] as const
export type MobilePlatform = (typeof mobilePlatforms)[number]

export interface MergeCommandInput {
  archivePaths: string[]
  outputs: TestRunExportRequest[]
  allArtifacts: boolean
  force: boolean
}

export const reportTargets = ['github'] as const
export type ReportTarget = (typeof reportTargets)[number]

export interface ReportCommandInput {
  target: ReportTarget
  runId?: string
  comment: boolean
  commentKey?: string
  reportUrl?: string
  configPath?: string
}

export interface AppsCommandInput {
  platform: MobilePlatform
  all: boolean
}

export const cacheOperations = ['inspect', 'clear', 'ls', 'stats'] as const
export type CacheOperation = (typeof cacheOperations)[number]

export interface CacheCommandInput {
  operation: CacheOperation
  configPath?: string
}

export interface DoctorCommandInput extends ProjectCommandInput {
  verbose: boolean
  /** Opt-in npm registry lookup for a newer CLI release. */
  checkUpdates: boolean
  /** Opt-in real request to each configured model (billed by the provider). */
  checkModel: boolean
}

export interface UpgradeCommandInput {
  /** Run the upgrade command instead of printing it. */
  run: boolean
}

export type McpCommandInput = ProjectCommandInput

export interface ExploreCommandInput extends ProjectCommandInput {
  goal?: string
  profile?: string
  session?: string
  maxSteps: number
  timeoutMs: number
  allowRemote: boolean
  /** Git ref for the changed-paths focus hint. */
  changedSince?: string
  headed: boolean
}

export interface GuideCommandInput {
  topic?: string
}

export interface CliActions {
  run(input: RunCommandInput): Promise<number>
  studio(input: StudioCommandInput): Promise<number>
  init(input: InitCommandInput): Promise<number>
  check(input: ProjectCommandInput): Promise<number>
  migrate(input: MigrateCommandInput): Promise<number>
  compare(input: CompareCommandInput): Promise<number>
  importArchive(input: ImportCommandInput): Promise<number>
  exportRun(input: ExportCommandInput): Promise<number>
  merge(input: MergeCommandInput): Promise<number>
  report(input: ReportCommandInput): Promise<number>
  apps(input: AppsCommandInput): Promise<number>
  cache(input: CacheCommandInput): Promise<number>
  doctor(input: DoctorCommandInput): Promise<number>
  mcp(input: McpCommandInput): Promise<number>
  explore(input: ExploreCommandInput): Promise<number>
  upgrade(input: UpgradeCommandInput): Promise<number>
  guide(input: GuideCommandInput): Promise<number>
}
