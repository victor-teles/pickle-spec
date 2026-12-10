export type {
  ExecutionSettings,
  ResolvedRunConfiguration,
  RunConfiguration,
  RunExtensionManifest,
  RunExtensions,
} from './src/configuration/configuration'
export {
  executionSettingsSchema,
  resolveRunConfiguration,
  runConfigurationSchema,
  validateProjectRunConfiguration,
  validateRunConfiguration,
} from './src/configuration/configuration'
export { persistedEvidenceKinds } from './src/evidence/evidence'
export type {
  EnvironmentDiagnostic,
  EnvironmentRemediation,
} from './src/execution/environment-diagnostic'
export type {
  ActionEvidence,
  ActionEvidenceInput,
  ActionScreenshot,
  ActionSourceEvidence,
  ActionTargetState,
  ApplicationOutputEvidenceAvailability,
  ArtifactEvidenceLink,
  DiagnosticEntry,
  DiagnosticLevel,
  DiagnosticOrigin,
  EvidenceAvailability,
  EvidenceAvailabilityState,
  EvidenceKind,
  ExecutionCachePolicy,
  ExecutionMode,
  AuthoredReplayExecution,
  ExecutionPolicy,
  ExecutionTargetAdapter,
  ExecutionTargetProfile,
  ExecutionTimeouts,
  FidelityPolicy,
  OpenSessionInput,
  CacheRepair,
  RemainingOutcomeStep,
  ReplayCacheInput,
  ReplayStop,
  ResolvedAction,
  RetryPolicy,
  RunEvent,
  RunEventPayload,
  RunEventRange,
  RunEventScope,
  ScenarioAttempt,
  ScenarioAttemptSession,
  ScenarioApiOptions,
  ScenarioSessionInput,
  ScenarioFailureKind,
  ScenarioSessionOutcome,
  ScenarioSessionRole,
  SecretValues,
  SessionStateDescription,
  SessionStateValue,
  OpenSessionStateInput,
  ScenarioExecution,
  ScenarioExecutionCache,
  ScenarioHookContext,
  ScenarioHooks,
  ScenarioIdentity,
  ScenarioRun,
  ScenarioTargetSession,
  SharedEvidenceActivity,
  SharedEvidenceCacheDecisionType,
  SharedEvidenceCost,
  SharedEvidenceExecution,
  SharedEvidenceObservation,
  SharedEvidenceOutcome,
  SharedEvidenceTiming,
  SharedEvidenceVersionObservation,
  StepEvaluation,
  StepExecution,
  StepExecutionContext,
  StepExecutionTargetAdapter,
  StepHandoff,
  StepTargetSession,
  TargetSession,
  TargetSessionCompletion,
  TargetSessionReplayRepresentation,
  TestArtifact,
  TestResult,
  TestResultState,
  TestRunShard,
  TestRunExploration,
  ExplorationChangedSince,
  ExplorationFinding,
  ExplorationRecord,
  ExplorationSeverity,
  ExplorationStopReason,
  TestStepResult,
  TraceActivityKind,
  TraceEntry,
  VisualComparison,
  VisualComparisonOutcome,
} from './src/execution/run-scenario'
export {
  evidenceKinds,
  testRunSchemaVersion,
  explorationSeverities,
  explorationStopReasons,
  actionEvidenceVersion,
  diagnosticLevels,
  diagnosticOrigins,
  finalScenarioAttempt,
  isEvidenceState,
  isFlakyResult,
  isSessionRefreshAttempt,
  isSetupAttempt,
  scenarioFailureKinds,
  scenarioSessionOutcomes,
  scenarioSessionRoles,
  runScenario,
  sharedEvidenceCacheDecisionTypes,
  sharedEvidenceObservationVersion,
  traceActivityKinds,
  reviewableVisualComparisonOutcomes,
  visualComparisonOutcomes,
} from './src/execution/run-scenario'
export type {
  RunApiOptions,
  RunScenariosInput,
  RunScheduleInput,
  RunTarget,
  ScenarioCompletion,
  ScheduledTestResult,
} from './src/execution/run-scenarios'
export {
  runScenarios,
  scheduleScenarios,
  validateTargetSelection,
} from './src/execution/run-scenarios'
export type { FailureLimit } from './src/execution/failure-limit'
export type {
  ModelBudget,
  ModelBudgetLimit,
  ModelBudgetMeter,
  ResolvedModelBudget,
  ResolvedModelBudgetLimit,
} from './src/execution/model-budget'
export {
  createModelBudgetMeter,
  findModelBudgetExceeded,
  ModelBudgetExceededError,
  resolveModelBudget,
} from './src/execution/model-budget'
export { createFailureLimit } from './src/execution/failure-limit'
export type {
  PauseGate,
  PauseGateState,
  StepGate,
  StepGateContext,
} from './src/execution/step-gate'
export { createPauseGate } from './src/execution/step-gate'
export type {
  SealedSessionState,
  SessionAdditionalDataInput,
  SessionCipher,
} from './src/execution/sessions/session-crypto'
export {
  createSessionCipher,
  sessionAdditionalData,
} from './src/execution/sessions/session-crypto'
export type {
  SessionAcquisition,
  SessionCapture,
  SessionCaptureInput,
  SessionEnvelope,
  SessionKey,
  SessionRegistry,
  SessionRegistryOptions,
  SessionSetupRun,
} from './src/execution/sessions/session-registry'
export {
  createSessionRegistry,
  defaultSessionMaxAgeMinutes,
} from './src/execution/sessions/session-registry'
export type {
  CacheOutcome,
  CacheWriteOutcome,
  DeserializeExecutionCacheEnvelopeInput,
  ExecutionCacheAdapter,
  ExecutionCacheCoordination,
  ExecutionCacheEntryMetadata,
  ExecutionCacheEntrySnapshot,
  ExecutionCacheEnvelope,
  ExecutionCacheKey,
  ExecutionCacheKeyInput,
  ExecutionCacheLease,
  ExecutionCacheLeaseAcquisition,
  ExecutionCacheLeasePublicationResult,
  ExecutionCacheLeaseWaitResult,
  ExecutionCachePayloadValidator,
  ExecutionCachePrefixPolicy,
  ExecutionCacheStore,
  ExecutionCacheTerminalOutcome,
  ExecutionCacheUncacheableReason,
  ExecutionCacheWriteMetadata,
  ExecutionCacheWriteResult,
  ReplayHandoff,
  ReplayStopReason,
  SerializedExecutionCacheEnvelope,
  SerializedExecutionCacheTerminalOutcome,
} from './src/execution-cache/execution-cache'
export {
  anyApplicationRevision,
  cacheWriteOutcomes,
  deserializeExecutionCacheEnvelope,
  deserializeExecutionCacheTerminalOutcome,
  executionCacheApplicationRevision,
  executionCacheEnvelopeSchemaVersion,
  prefixPolicyOf,
  replayHandoffs,
  replayStopReasons,
  resolveExecutionCacheKey,
  serializeExecutionCacheEnvelope,
  serializeExecutionCacheTerminalOutcome,
} from './src/execution-cache/execution-cache'
export type {
  ExecutionCacheLeaseTiming,
  LocalExecutionCache,
  LocalExecutionCacheOptions,
} from './src/execution-cache/local-execution-cache'
export {
  defaultExecutionCacheMaxBytes,
  openLocalExecutionCache,
} from './src/execution-cache/local-execution-cache'
export type {
  ProjectExecutionCache,
  ProjectExecutionCacheOptions,
  ReadOnlyExecutionCache,
} from './src/execution-cache/project-execution-cache'
export { openProjectExecutionCache } from './src/execution-cache/project-execution-cache'
export { requiredVariablesAreValid } from './src/execution-cache/scenario/scenario-cache-run'
export type {
  ExecutionPlanApplicability,
  ExecutionPlanDisplay,
  ExecutionPlanDraftDisplay,
  ExecutionPlanOperationDisplay,
  ExecutionPlanStepDisplay,
  ExecutionPlanTargetDisplay,
  ExecutionPlanTemplateDisplay,
  ExecutionPlanTemplateSegment,
  ExecutionPlanUnavailableReason,
  ExecutionPlanUncachedStep,
} from './src/execution-plans/execution-plan-display'
export {
  canonicalJson,
  createPlanRevision,
  parsePlanRevision,
  parsePlanSelection,
  parseUniqueKeyJson,
  planDigest,
  planSlotId,
  selectionDigest,
  serializePlanDocument,
} from './src/execution-plans/execution-plan-json'
export type {
  Actor,
  Digest,
  PlanOrigin,
  PlanResult,
  PlanRevision,
  PlanRevisionContent,
  PlanScope,
  PlanSelection,
  PlanUnavailableReason,
  RunReference,
  StepIdentity,
  IntentReview,
  ValidationReceipt,
  ValidationHead,
  PlanUse,
} from './src/execution-plans/execution-plan-revision'
export {
  planUseSchema,
  intentReviewSchema,
  validationHeadSchema,
  validationReceiptSchema,
} from './src/execution-plans/execution-plan-revision'
export type {
  InputSnapshotDigester,
  LocalPlanValidationStore,
  PublishValidationInput,
  PublishedValidation,
  ValidationInputSnapshot,
} from './src/execution-plans/local-plan-validation-store'
export {
  openLocalPlanValidationStore,
  validationBasisDigest,
} from './src/execution-plans/local-plan-validation-store'
export type {
  LocalExecutionPlanStore,
  LocalExecutionPlanStoreOptions,
  PlanRevisionHistory,
  PlanSelectionInspection,
  PlanSelectionRecord,
  UnavailablePlanRevision,
  WritePlanSelectionInput,
  WritePlanSelectionResult,
} from './src/execution-plans/local-execution-plan-store'
export { openLocalExecutionPlanStore } from './src/execution-plans/local-execution-plan-store'
export type {
  AllureArchiveOptions,
  AllureAttachment,
  AllureAttachmentFile,
  AllureResultFile,
  AllureResultsProjection,
  AllureStatusDetails,
  AllureStep,
  AllureTestResult,
} from './src/exports/allure-results'
export {
  assertAllureArtifactPath,
  createAllureResultsZip,
  projectAllureResults,
} from './src/exports/allure-results'
export type {
  ImportedRunArchive,
  ImportRunArchiveInput,
  RunArchive,
  RunArchiveArtifact,
  WriteRunArchiveInput,
} from './src/exports/archive'
export {
  importRunArchive,
  readRunArchive,
  writeRunArchive,
} from './src/exports/archive'
export type { MergeRunArchivesOptions } from './src/exports/archive/archive-merge'
export {
  isSharedSetupResult,
  mergeRunArchives,
} from './src/exports/archive/archive-merge'
export type { RunArchiveMergeErrorCode } from './src/exports/archive/archive-merge-error'
export { RunArchiveMergeError } from './src/exports/archive/archive-merge-error'
export type { MarkdownSummaryOptions } from './src/exports/markdown-summary'
export { formatMarkdownSummary } from './src/exports/markdown-summary'
export type { FormatHtmlOptions, HtmlArtifactMode } from './src/exports/outputs'
export {
  formatHtml,
  formatJson,
  formatJunit,
  formatNdjson,
} from './src/exports/outputs'
export type {
  PublishTestRunExportsInput,
  TestRunExportFormat,
  TestRunExportOutcome,
  TestRunExportRequest,
} from './src/exports/test-run-exports'
export {
  publishTestRunExports,
  testRunExportFormats,
} from './src/exports/test-run-exports'
export type {
  ComparedResultPair,
  ComparedResultSide,
  ResultChangeKind,
  TestRunComparison,
} from './src/results/compare'
export { compareTestRuns } from './src/results/compare'
export {
  historicalDurationsFrom,
  latestFinishedTestRun,
  latestHistoricalDurations,
} from './src/results/historical-durations'
export type { FindingConfirmationStatus } from './src/results/exploration'
export {
  explorationRecordOf,
  findingConfirmationStatus,
  findingProposalRequest,
} from './src/results/exploration'
export {
  explorationFindingSchema,
  explorationRecordSchema,
  testRunExplorationSchema,
} from './src/results/schema/exploration-schema'
export { publicRunEvent, publicTestResult } from './src/results/public-results'
export type { FailureTrace } from './src/results/failure-trace'
export { failureTraces, renderFailureTrace } from './src/results/failure-trace'
export type {
  SuiteHealth,
  SuiteHealthCache,
  SuiteHealthCost,
  SuiteHealthDistribution,
  SuiteHealthInference,
  SuiteHealthOptions,
  SuiteHealthQuery,
  SuiteHealthRatio,
  SuiteHealthResultCounts,
  SuiteHealthRevision,
  SuiteHealthRun,
  SuiteHealthScenario,
  SuiteHealthScenarioRankings,
  SuiteHealthUncacheableReason,
  SuiteHealthWindow,
} from './src/results/suite-health'
export {
  durationDistribution,
  loadSuiteHealth,
  suiteHealthFrom,
} from './src/results/suite-health'
export type { SuiteHealthWindowSize } from './src/results/suite-health-schema'
export {
  defaultSuiteHealthWindowSize,
  isSuiteHealthWindowSize,
  suiteHealthSchema,
  suiteHealthWindowSizes,
} from './src/results/suite-health-schema'
export type { RerunFilter } from './src/results/rerun'
export { selectRerunResults } from './src/results/rerun'
export type {
  ArtifactCapturePolicy,
  CreateTestRunOptions,
  EvidencePersistencePolicy,
  PersistedTestRun,
  RetentionPolicy,
  RetentionResult,
  TestRunManifest,
  TestRunStorageInspection,
  TestRunStore,
  TestRunStoreOptions,
  TestRunSummary,
} from './src/results/test-run-store'
export {
  defaultRetention,
  defaultRunStorageWarningBytes,
  openTestRunStore,
  slug,
} from './src/results/test-run-store'
export type { LocalProjectStorage } from './src/storage/local-project-storage'
export {
  executionCacheProjectKey,
  localProjectKey,
  resolveLocalProjectStorage,
} from './src/storage/local-project-storage'

export {
  testRunManifestSchema,
  testResultSchema,
} from './src/results/schema/test-result-schema'
export { runEventSchema } from './src/results/schema/run-event-schema'
