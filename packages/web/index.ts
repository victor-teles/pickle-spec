export type { FidelityPolicy } from '@pickle-spec/runner'
export type {
  BlockedResourceType,
  ResolvedFidelity,
} from './src/adapter/configuration/fidelity'
export {
  blockedResourceTypes,
  resolveFidelityPolicy,
} from './src/adapter/configuration/fidelity'
export type { WebEnvironmentRuntime } from './src/adapter/configuration/web-environment'
export {
  diagnoseWebEnvironment,
  webEnvironmentProbeKey,
} from './src/adapter/configuration/web-environment'
export {
  browserProviderIdPattern,
  defaultModelName,
  webProfiles,
} from './src/adapter/configuration/web-options'
export {
  browserModelApiKeyEnvNames,
  browserModelLabel,
  browserModelNeedsApiKey,
  modelApiKeyEnvNames,
  modelApiKeyProviders,
} from './src/adapter/session/web-browser-options'
export type {
  ModelCheckResult,
  ModelCheckStatus,
} from './src/adapter/models/model-check'
export {
  checkModelAccess,
  modelCheckCost,
} from './src/adapter/models/model-check'
export type { WebLogicalSession } from './src/adapter/session/web-pool'
export {
  IsolationVerificationError,
  WebProcessPool,
} from './src/adapter/session/web-pool'
export type {
  BrowserOptions,
  BrowserProvider,
  BrowserProviderCheckContext,
  BrowserProviderContext,
  BrowserProviderOptions,
  BrowserProviderOptionValue,
  BrowserProviderRegistry,
  BrowserProviderSession,
  ScreenshotOptions,
  WebAccessibilitySnapshot,
  WebAdapterOptions,
  WebAutomation,
  WebAutomationFactory,
  WebBrowserProcess,
  WebDirectExecutionResult,
  WebIsolationState,
  WebLiveViewportTarget,
  WebLiveViewportUpdate,
  WebObservedAction,
  WebObserveOptions,
  WebSessionCookie,
  WebSessionOrigin,
  WebSessionState,
  VisualSnapshotMode,
  WebVisualBehavior,
  WebVisualCapture,
  WebVisualCaptureRequest,
  WebVisualEnvironment,
} from './src/adapter/web-adapter'
export {
  describeWebSessionState,
  parseWebSessionState,
} from './src/adapter/session/web-session-state'
export {
  browserProviderId,
  builtInBrowserProviderIds,
  createWebAdapter,
  defineBrowserProvider,
  screenshotModes,
  visualSnapshotModes,
  validateWebAdapterOptions,
  webAdapterOptionsSchema,
} from './src/adapter/web-adapter'
export type {
  WebAuthoringModel,
  WebAuthoringModelOptions,
  WebAuthoringRequest,
} from './src/authoring/web-authoring-model'
export { createWebAuthoringModel } from './src/authoring/web-authoring-model'
export { resolveWebArtifactCapture } from './src/evidence/web-artifact'
export type {
  WebExecutionCachePayload,
  WebInstruction,
  WebLocator,
  WebSecretResolver,
  WebTemplate,
} from './src/execution-cache/web-execution-cache'
export {
  parseWebExecutionCachePayload,
  webTargetConfigurationFingerprint,
} from './src/execution-cache/web-execution-cache'
export type { ReplaceWebInteractionTarget } from './src/execution-cache/web-plan-editor'
export { replaceWebInteractionTarget } from './src/execution-cache/web-plan-editor'
export { projectWebExecutionPlan } from './src/execution-cache/web-plan-projector'
export type { ValidatedWebExecutionPlan } from './src/execution-cache/web-plan-validator'
export {
  validateWebExecutionPlanCandidate,
  webPlanValidatorVersion,
} from './src/execution-cache/web-plan-validator'
export { decodePng, PngFormatError, pngSize } from './src/visual/png'
export {
  readVisualMetadata,
  visualMetadataKeyword,
} from './src/visual/visual-baseline'
export {
  assertPhysicallyInsideProject,
  projectFilePath,
  writeProjectFile,
} from './src/visual/visual-files'
export type {
  ExplorationGuard,
  ExplorationGuardDecision,
} from './src/exploration/exploration-guard'
export {
  createExplorationGuard,
  isLoopbackUrl,
} from './src/exploration/exploration-guard'
export type {
  WebExplorationTurn,
  WebExplorationTurnDraft,
  WebExplorationTurnRequest,
} from './src/exploration/exploration-turn'
export {
  explorationFocusPathLimit,
  explorationFocusPaths,
  explorationTurnInstruction,
  explorationTurnModelSchema,
  explorationTurnSchema,
} from './src/exploration/exploration-turn'
export type {
  ExploreWebApplicationInput,
  WebExplorationResult,
  WebExplorationStep,
} from './src/exploration/web-exploration'
export {
  defaultExplorationMaxSteps,
  defaultExplorationTimeoutMs,
  exploreWebApplication,
} from './src/exploration/web-exploration'
export type { WebExplorationSession } from './src/exploration/web-exploration-session'
export { openWebExplorationSession } from './src/exploration/web-exploration-session'
