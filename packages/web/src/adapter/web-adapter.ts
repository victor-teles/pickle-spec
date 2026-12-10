import type { StepExecutionTargetAdapter } from '@pickle-spec/runner'
import {
  parseWebExecutionCachePayload,
  webPrefixStepCount,
  webTargetConfigurationFingerprint,
} from '../execution-cache/web-execution-cache'
import { projectWebExecutionPlan } from '../execution-cache/web-plan-projector'
import { createStagehandFactory } from './automation/stagehand-factory'
import type { WebAutomationFactory } from './automation/web-automation'
import { resolveFidelityPolicy } from './configuration/fidelity'
import type { WebAdapterOptions } from './configuration/web-options'
import { resolveBrowserProvider } from './providers/browser-providers'
import { WebProcessPool } from './session/web-pool'
import { describeWebSessionState } from './session/web-session-state'
import {
  type OpenWebSessionContext,
  openWebSession,
  type WebAdapterBehavior,
} from './session/web-session'

export type {
  WebSessionCookie,
  WebSessionOrigin,
  WebSessionState,
} from './session/web-session-state'
export type {
  WebAccessibilitySnapshot,
  WebActResult,
  WebAutomation,
  WebAutomationFactory,
  WebBrowserProcess,
  WebClientContext,
  WebDirectExecutionResult,
  WebIsolationState,
  WebObservedAction,
  WebObserveOptions,
  WebScreenshotCapture,
  WebVerificationResult,
  WebVisualCapture,
  WebVisualCaptureRequest,
  WebVisualEnvironment,
} from './automation/web-automation'
export type {
  BrowserOptions,
  ScreenshotOptions,
  WebAdapterOptions,
} from './configuration/web-options'
export {
  browserProviderId,
  builtInBrowserProviderIds,
  screenshotModes,
  validateWebAdapterOptions,
  webAdapterOptionsSchema,
} from './configuration/web-options'
export type {
  BrowserProvider,
  BrowserProviderCheckContext,
  BrowserProviderContext,
  BrowserProviderOptions,
  BrowserProviderOptionValue,
  BrowserProviderRegistry,
  BrowserProviderSession,
} from './providers/browser-provider'
export { defineBrowserProvider } from './providers/browser-provider'
export type {
  WebLiveViewportTarget,
  WebLiveViewportUpdate,
} from './live-viewport'

export type { WebAdapterBehavior } from './session/web-session'
export type {
  VisualSnapshotMode,
  WebVisualBehavior,
} from '../visual/visual-comparison'
export { visualSnapshotModes } from '../visual/visual-comparison'

export function createWebAdapter(
  options: WebAdapterOptions,
  factory?: WebAutomationFactory,
  behavior: WebAdapterBehavior = {},
): StepExecutionTargetAdapter {
  // A custom automation factory owns its browser; otherwise an unknown provider fails now.
  if (factory === undefined) {
    resolveBrowserProvider(options.browser, behavior.browserProviders)
  }
  const automationFactory =
    factory ?? createStagehandFactory(behavior.browserProviders)
  const requireProviderApiKey = factory === undefined
  const fidelity = resolveFidelityPolicy(options)
  const pool = new WebProcessPool({
    factory: automationFactory,
    idleTimeoutMs: options.browser?.idleTimeoutMs,
  })
  const sessionContext: OpenWebSessionContext = {
    options,
    behavior,
    requireProviderApiKey,
    fidelity,
    pool,
  }

  return {
    capabilities: ['web', 'screenshots', 'traces', 'diagnostics', 'recordings'],
    executionCache: {
      adapterKind: 'web',
      adapterCacheSchemaVersion: '1',
      targetConfigurationFingerprint: webTargetConfigurationFingerprint({
        options,
        behavior,
        fidelity,
      }),
      parse: parseWebExecutionCachePayload,
      prefixStepCount: webPrefixStepCount,
      describeSteps: projectWebExecutionPlan,
    },
    fidelityPolicy: {
      profile: fidelity.profile,
      tradeOffs: fidelity.tradeOffs,
    },
    supportsSessionState: true,
    supportsSecretHandles: true,
    supportsVisualComparison: true,
    supportsApiSteps: true,
    describeSessionState: describeWebSessionState,
    async dispose() {
      await pool.dispose()
    },
    async openSession(input) {
      return openWebSession(sessionContext, input)
    },
  }
}
