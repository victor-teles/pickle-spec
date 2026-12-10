import type { ActionTargetState, TestArtifact } from '@pickle-spec/runner'
import type { ScenarioVariableBinding, VisualScope } from '@pickle-spec/spec'
import type { CollectedWebEvidence } from '../../evidence/web-evidence'
import type {
  WebAssertionDraft,
  WebInstruction,
  WebSecretResolver,
} from '../../execution-cache/web-execution-cache'
import type { WebSessionState } from '../session/web-session-state'
import type { ResolvedFidelity } from '../configuration/fidelity'
import type { BrowserOptions } from '../configuration/web-options'
import type { WebLiveViewport } from '../live-viewport'
import type {
  WebExplorationTurnDraft,
  WebExplorationTurnRequest,
} from '../../exploration/exploration-turn'

export interface WebObservedAction {
  description: string
  handle: unknown
}

export interface WebIsolationState {
  cookieCount: number
  storageKeyCount: number
}

export interface WebActResult {
  success: boolean
  message?: string
}

/** Model use that an automation context reported so far. */
export interface WebModelUsage {
  /** Input plus output tokens, as the model reported them. */
  totalTokens: number
}

export interface WebVerificationResult {
  meetsExpectation: boolean
  actualState: string
}

export interface WebScreenshotCapture {
  format: 'png' | 'jpeg'
  fullPage: boolean
}

export interface WebVisualCaptureRequest {
  scope: VisualScope
  /** CSS selector of the compared element when `scope` is `element`. */
  element?: string
  /** CSS selectors painted over before capture. */
  mask: readonly string[]
  /** Upper bound for waiting on fonts and a settled page. */
  timeoutMs: number
}

/** Where a screenshot was rendered; baselines are only comparable within one. */
export interface WebVisualEnvironment {
  deviceScaleFactor: number
  /** Engine and major version, for example `Chromium 151`. */
  browser: string
  /** Browser host platform, for example `macOS` or `Linux`. */
  platform: string
}

export type WebVisualCapture =
  | {
      kind: 'captured'
      png: Uint8Array
      environment: WebVisualEnvironment
      /** False when consecutive captures never matched (the page kept changing). */
      stable: boolean
    }
  | { kind: 'element-not-found'; reason: string }

export interface WebClientContext {
  browser: BrowserOptions
  mode?: 'adaptive' | 'replay'
  fidelity?: ResolvedFidelity
  signal?: AbortSignal
  onLiveViewport?: (viewport: WebLiveViewport) => void
}

/** The current page as text, for a coding agent's `observe` (no model call). */
export interface WebAccessibilitySnapshot {
  url: string
  title: string
  /** Indented accessibility tree: one node per line with its role and name. */
  tree: string
}

export interface WebDirectExecutionResult {
  success: boolean
  actualState?: string
  message?: string
}

export interface WebObserveOptions {
  /**
   * Secret names the prompt references as `%NAME%` placeholders. The model
   * sees only the placeholder; never pass a secret value.
   */
  secretNames?: readonly string[]
}

export interface WebAutomation {
  navigate(url: string, signal?: AbortSignal): Promise<void>
  observe(
    prompt: string,
    signal?: AbortSignal,
    options?: WebObserveOptions,
  ): Promise<WebObservedAction[]>
  act(action: WebObservedAction, signal?: AbortSignal): Promise<WebActResult>
  verify(prompt: string, signal?: AbortSignal): Promise<WebVerificationResult>
  /**
   * One exploration turn for `pickle explore`: a single model call about the
   * current page. The caller validates the response's limits again. Never
   * pass a secret value or session state in the request.
   */
  exploreTurn?(
    request: WebExplorationTurnRequest,
    signal?: AbortSignal,
  ): Promise<WebExplorationTurnDraft>
  compileAssertion?(
    prompt: string,
    signal?: AbortSignal,
  ): Promise<WebAssertionDraft | readonly WebAssertionDraft[]>
  /**
   * Executes a compiled instruction without the model. `secrets` resolves
   * `{ secret }` segments of input values at fill time.
   */
  executeInstruction?(
    instruction: WebInstruction,
    bindings: readonly ScenarioVariableBinding[],
    signal?: AbortSignal,
    secrets?: WebSecretResolver,
  ): Promise<WebDirectExecutionResult>
  /** Captures cookies and localStorage after a setup Scenario passed. */
  exportSessionState?(): Promise<WebSessionState>
  /** Applies captured state to a clean context before the first step. */
  importSessionState?(state: WebSessionState): Promise<void>
  screenshot(options: WebScreenshotCapture): Promise<Uint8Array>
  /**
   * Captures a stable PNG for visual comparison: fonts loaded, caret hidden,
   * animations disabled, masks and secret-filled fields painted over.
   */
  captureVisual?(
    request: WebVisualCaptureRequest,
    signal?: AbortSignal,
  ): Promise<WebVisualCapture>
  summarizeTarget?(): Promise<ActionTargetState>
  /** Reads the page's accessibility tree without calling the model. */
  accessibilitySnapshot?(
    signal?: AbortSignal,
  ): Promise<WebAccessibilitySnapshot>
  startRecording?(path: string): Promise<void>
  stopRecording?(): Promise<TestArtifact>
  readIsolationState(): Promise<WebIsolationState>
  /** Tokens the model reported for this context, when the model reports usage. */
  modelUsage?(): WebModelUsage
  consumeEvidence?(): CollectedWebEvidence | Promise<CollectedWebEvidence>
  close(): Promise<void>
}

export interface WebBrowserProcess {
  openContext(input: WebClientContext): Promise<WebAutomation>
  close(): Promise<void>
}

export interface WebAutomationFactory {
  launch(input: WebClientContext): Promise<WebBrowserProcess>
}
