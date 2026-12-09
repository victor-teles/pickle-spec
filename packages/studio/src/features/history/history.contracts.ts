import type {
  HtmlArtifactMode,
  SuiteHealth,
  SuiteHealthQuery,
  TestResultState,
  TestRunComparison,
  TestRunExportFormat,
  TestRunManifest,
  TestRunStorageInspection,
  TestRunSummary,
} from '@pickle-spec/runner'

type StudioRunReportFormat = Exclude<TestRunExportFormat, 'html'>

export type StudioRunReportRequest =
  | {
      runId: string
      format: 'html'
      htmlArtifacts: HtmlArtifactMode
    }
  | {
      runId: string
      format: StudioRunReportFormat
      htmlArtifacts?: never
    }

export type StudioRunReport = string | Uint8Array

interface StudioRunReportDescriptor {
  format: TestRunExportFormat
  label: string
  contentType: string
  filenameSuffix: string
}

export const studioRunReportDescriptors = [
  {
    format: 'json',
    label: 'JSON report',
    contentType: 'application/json; charset=utf-8',
    filenameSuffix: '.json',
  },
  {
    format: 'ndjson',
    label: 'NDJSON events',
    contentType: 'application/x-ndjson; charset=utf-8',
    filenameSuffix: '.ndjson',
  },
  {
    format: 'junit',
    label: 'JUnit report',
    contentType: 'application/xml; charset=utf-8',
    filenameSuffix: '.xml',
  },
  {
    format: 'html',
    label: 'HTML report',
    contentType: 'text/html; charset=utf-8',
    filenameSuffix: '.html',
  },
  {
    format: 'archive',
    label: 'Run archive',
    contentType: 'application/json; charset=utf-8',
    filenameSuffix: '.pickle-run.json',
  },
  {
    format: 'markdown',
    label: 'Markdown summary',
    contentType: 'text/markdown; charset=utf-8',
    filenameSuffix: '.md',
  },
  {
    format: 'allure',
    label: 'Allure results',
    contentType: 'application/zip',
    filenameSuffix: '-allure-results.zip',
  },
] satisfies StudioRunReportDescriptor[]

export function studioRunReportDescriptor(
  value: string,
): StudioRunReportDescriptor | undefined {
  return studioRunReportDescriptors.find(({ format }) => format === value)
}

export type StudioLatestResult = {
  specificationUri: string
  scenarioId: string
  examplesRowId?: string
  profileId: string
  scenarioName: string
  state: TestResultState
  runId: string
  finishedAt?: string
  attempt: number
}

export type StudioLatestResults = {
  results: readonly StudioLatestResult[]
  scannedRuns: number
  truncated: boolean
}

export interface StudioHistoryGateway {
  list(): Promise<StudioHistory>
  latestResults(): Promise<StudioLatestResults>
  /** Suite health over the newest finished Test runs. Optional: older gateways omit it. */
  health?(query: SuiteHealthQuery): Promise<SuiteHealth>
  compare(
    baselineRunId: string,
    candidateRunId: string,
  ): Promise<TestRunComparison>
  importArchive(bytes: Uint8Array): Promise<TestRunManifest>
  exportReport(request: StudioRunReportRequest): Promise<StudioRunReport>
  deleteEligible(): Promise<{
    removed: string[]
    beforeBytes: number
    afterBytes: number
  }>
  pin(runId: string): Promise<void>
  unpin(runId: string): Promise<void>
}

export interface StudioRetentionPolicy {
  maxAgeMs?: number
  maxBytes?: number
}

export interface StudioHistory {
  runs: readonly TestRunSummary[]
  retention: StudioRetentionPolicy
  storage: TestRunStorageInspection
}

export interface StudioRunsIndex extends StudioHistory {
  activeRunIds: readonly string[]
}
