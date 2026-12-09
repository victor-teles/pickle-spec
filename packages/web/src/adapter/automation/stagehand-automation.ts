import { parseObservedActionPayload } from '../../execution-cache/web-cache-compilation'
import type {
  BrowserContext,
  Stagehand,
  StagehandBrowser,
  StagehandResultMetadata,
  StagehandClientExtractOptions as StagehandExtractOptions,
  StagehandClientObserveOptions as StagehandObserveOptions,
} from '@browserbasehq/stagehand'
import type { ScenarioVariableBinding } from '@pickle-spec/spec'
import { z } from 'zod'
import {
  type createWebEvidenceCollector,
  instrumentWebEvidencePages,
} from '../../evidence/web-evidence'
import {
  startWebRecording,
  type WebRecording,
} from '../../evidence/web-recording'
import {
  bindWebTemplate,
  instructionSecretNames,
  type WebAssertionDraft,
  type WebInstruction,
  type WebSecretResolver,
  webAssertionCompileSchema,
} from '../../execution-cache/web-execution-cache'
import { secretPlaceholder } from '../../execution-cache/web-step'
import {
  explorationTurnInstruction,
  explorationTurnModelSchema,
  type WebExplorationTurnRequest,
} from '../../exploration/exploration-turn'
import {
  localStorageRestoreScript,
  type WebSessionState,
} from '../session/web-session-state'
import type { BrowserOptions } from '../configuration/web-options'
import {
  startStagehandLiveViewport,
  type WebLiveViewport,
  type WebLiveViewportController,
} from '../live-viewport'
import { withAbort } from './abort'
import { createDirectBrowser } from './direct-browser'
import { stabilizeSelector } from './stable-selector'
import { captureStagehandVisual } from './visual-capture'
import type {
  WebAutomation,
  WebIsolationState,
  WebObservedAction,
  WebObserveOptions,
  WebScreenshotCapture,
  WebVisualCapture,
  WebVisualCaptureRequest,
} from './web-automation'

function requiredObservedAction(action: WebObservedAction) {
  const parsed = parseObservedActionPayload(action.handle)
  if (!parsed) throw new Error('Invalid observed browser action')
  return parsed
}

const verificationSchema = z.object({
  meetsExpectation: z
    .boolean()
    .describe('Whether the current page satisfies the stated expectation'),
  actualState: z
    .string()
    .describe('Short description of the relevant page state actually observed'),
})

export type StagehandTimeouts = {
  navigationTimeoutMs: number
  observeTimeoutMs: number
  actTimeoutMs: number
}

type WebTargetSnapshot = {
  location: string
  readyState: 'loading' | 'interactive' | 'complete'
  activeElementTag?: string
  activeElementRole?: string
}

async function activePage(context: BrowserContext) {
  const page = await context.activePage()
  if (!page) throw new Error('No active browser page')
  return page
}

async function readStagehandIsolation(
  context: BrowserContext,
): Promise<WebIsolationState> {
  const cookieCount = (await context.cookies()).length
  const page = await context.activePage()
  const storageKeyCount = page
    ? await page.evaluate<number>(
        '(() => { try { return localStorage.length } catch { return 0 } })()',
      )
    : 0
  return { cookieCount, storageKeyCount }
}

const secretVariableDescription = 'Secret supplied by Pickle Spec at run time'

/**
 * Stagehand `variables` for secret names. Each value is the `%NAME%`
 * placeholder itself: a secret value is never passed to Stagehand.
 */
function placeholderVariables(names: readonly string[]) {
  return Object.fromEntries(
    names.map((name) => [
      name,
      {
        value: secretPlaceholder(name),
        description: secretVariableDescription,
      },
    ]),
  )
}

const localStorageExportScript = `(() => {
  try {
    if (!/^https?:$/.test(location.protocol)) return undefined;
    const items = [];
    for (let index = 0; index < localStorage.length; index++) {
      const name = localStorage.key(index);
      if (name !== null) items.push({ name, value: localStorage.getItem(name) ?? '' });
    }
    return { origin: location.origin, localStorage: items };
  } catch { return undefined; }
})()`

class StagehandAutomation implements WebAutomation {
  private readonly direct
  /** Selectors of elements that received a secret; hidden from later model calls. */
  private readonly secretSelectors = new Set<string>()
  /** Input plus output tokens of every model call in this context. */
  private reportedTokens = 0
  private viewportHandle: WebLiveViewportController | undefined
  private viewportClosed = false
  private recording: WebRecording | undefined

  constructor(
    private readonly browser: StagehandBrowser,
    private readonly stagehand: Stagehand,
    private readonly timeouts: StagehandTimeouts,
    private readonly evidence: ReturnType<typeof createWebEvidenceCollector>,
    private readonly viewport?: {
      options: BrowserOptions
      onViewport: (viewport: WebLiveViewport) => void
      signal?: AbortSignal
    },
  ) {
    this.direct = createDirectBrowser(browser.context, {
      actionTimeoutMs: timeouts.actTimeoutMs,
      navigationTimeoutMs: timeouts.navigationTimeoutMs,
    })
  }

  async initialize(): Promise<this> {
    await this.instrumentPages()
    await this.initializeViewport()
    return this
  }

  private async instrumentPages() {
    const pages = await this.browser.context.pages()
    return instrumentWebEvidencePages(pages, this.evidence)
  }

  private async initializeViewport() {
    if (!this.viewport) return
    try {
      this.viewportHandle = await startStagehandLiveViewport({
        browser: this.browser,
        ...this.viewport,
      })
    } catch {}
  }

  private recordUsage(metadata: StagehandResultMetadata | undefined): void {
    const usage = metadata?.usage
    if (!usage) return
    const tokens = usage.inputTokens + usage.outputTokens
    if (Number.isFinite(tokens)) this.reportedTokens += tokens
  }

  modelUsage() {
    return { totalTokens: this.reportedTokens }
  }

  async screenshot(options: WebScreenshotCapture): Promise<Uint8Array> {
    const page = await activePage(this.browser.context)
    return new Uint8Array(
      await page.screenshot({
        type: options.format,
        fullPage: options.fullPage,
      }),
    )
  }

  async captureVisual(
    request: WebVisualCaptureRequest,
    signal?: AbortSignal,
  ): Promise<WebVisualCapture> {
    const page = await activePage(this.browser.context)
    // Fields that received a secret value are always painted over.
    return captureStagehandVisual(
      page,
      request,
      [...this.secretSelectors],
      signal,
    )
  }

  async summarizeTarget() {
    const page = await activePage(this.browser.context)
    const snapshot = await page.evaluate<WebTargetSnapshot>(`(() => ({
      location: location.href,
      readyState: document.readyState,
      activeElementTag: document.activeElement?.tagName?.toLowerCase(),
      activeElementRole: document.activeElement?.getAttribute('role') ?? undefined
    }))()`)
    const activeElement = [
      snapshot.activeElementTag,
      snapshot.activeElementRole ? `role=${snapshot.activeElementRole}` : '',
    ]
      .filter(Boolean)
      .join(' ')
    return {
      format: 'summary' as const,
      summary: [
        `Ready state: ${snapshot.readyState}`,
        activeElement ? `Active element: ${activeElement}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      location: snapshot.location,
    }
  }

  async accessibilitySnapshot(signal?: AbortSignal) {
    const page = await activePage(this.browser.context)
    const [snapshot, url, title] = await withAbort(
      Promise.all([page.snapshot(), page.url(), page.title()]),
      signal,
    )
    return { url, title, tree: snapshot.formattedTree }
  }

  async navigate(url: string, signal?: AbortSignal): Promise<void> {
    await this.instrumentPages()
    await this.direct.navigate(url, signal)
    await this.instrumentPages()
  }

  private async ignoredLocators() {
    if (this.secretSelectors.size === 0) return []
    const page = await activePage(this.browser.context)
    return [...this.secretSelectors].map((selector) => page.locator(selector))
  }

  async observe(
    prompt: string,
    signal?: AbortSignal,
    options: WebObserveOptions = {},
  ) {
    await this.instrumentPages()
    const observeOptions: StagehandObserveOptions = {
      timeout: this.timeouts.observeTimeoutMs,
    }
    const ignoreLocators = await this.ignoredLocators()
    if (ignoreLocators.length > 0)
      observeOptions.ignoreLocators = ignoreLocators
    const secretNames = options.secretNames ?? []
    if (secretNames.length > 0) {
      observeOptions.variables = placeholderVariables(secretNames)
    }
    const result = await withAbort(
      this.stagehand.observe(prompt, observeOptions),
      signal,
    )
    this.recordUsage(result.metadata)
    const page = await this.browser.context.activePage()
    const actions: WebObservedAction[] = []
    for (const action of result.data) {
      actions.push({
        description: action.description,
        handle: {
          ...action,
          selector: page
            ? await stabilizeSelector(page, action.selector)
            : action.selector,
        },
      })
    }
    return actions
  }

  async act(action: WebObservedAction, signal?: AbortSignal) {
    await this.instrumentPages()
    const result = await withAbort(
      this.stagehand.act(
        { ...requiredObservedAction(action), description: action.description },
        {
          timeout: this.timeouts.actTimeoutMs,
        },
      ),
      signal,
    )
    this.recordUsage(result.metadata)
    return {
      success: result.data.success,
      message: result.data.success ? undefined : result.data.message,
    }
  }

  private async extractOptions(): Promise<StagehandExtractOptions> {
    const extractOptions: StagehandExtractOptions = {
      timeout: this.timeouts.observeTimeoutMs,
    }
    const ignoreLocators = await this.ignoredLocators()
    if (ignoreLocators.length > 0) {
      extractOptions.ignoreLocators = ignoreLocators
    }
    return extractOptions
  }

  async verify(prompt: string, signal?: AbortSignal) {
    await this.instrumentPages()
    const result = await withAbort(
      this.stagehand.extract(
        `Extract whether the page currently satisfies this expectation: "${prompt}". ` +
          'Judge only the stated condition. Describe the relevant visible state.',
        verificationSchema,
        await this.extractOptions(),
      ),
      signal,
    )
    this.recordUsage(result.metadata)
    return result.data
  }

  async exploreTurn(request: WebExplorationTurnRequest, signal?: AbortSignal) {
    await this.instrumentPages()
    const result = await withAbort(
      this.stagehand.extract(
        explorationTurnInstruction(request),
        explorationTurnModelSchema,
        await this.extractOptions(),
      ),
      signal,
    )
    this.recordUsage(result.metadata)
    return result.data
  }

  async compileAssertion(prompt: string, signal?: AbortSignal) {
    await this.instrumentPages()
    const result = await withAbort(
      this.stagehand.extract(
        'Extract locators that confirm this expectation. Use element types and ' +
          'visible labels, not colors. Named fields, inputs, or buttons that ' +
          'should stay visible use kind visible, not inner text. Expected values ' +
          'must come from the expectation text, never from the current page ' +
          `value: "${prompt}"`,
        webAssertionCompileSchema,
        await this.extractOptions(),
      ),
      signal,
    )
    this.recordUsage(result.metadata)
    const page = await activePage(this.browser.context)
    const assertions: WebAssertionDraft[] = []
    for (const draft of result.data.assertions) {
      assertions.push(
        'selector' in draft
          ? {
              ...draft,
              selector: await stabilizeSelector(page, draft.selector),
            }
          : draft,
      )
    }
    return assertions
  }

  async executeInstruction(
    instruction: WebInstruction,
    bindings: readonly ScenarioVariableBinding[],
    signal?: AbortSignal,
    secrets?: WebSecretResolver,
  ) {
    await this.instrumentPages()
    if (
      'locator' in instruction &&
      instructionSecretNames(instruction).length > 0
    ) {
      // Hide the element before filling so a failed fill also stays hidden.
      const selector = bindWebTemplate(instruction.locator.selector, bindings)
      if (selector !== undefined) this.secretSelectors.add(selector)
    }
    return this.direct.execute(instruction, bindings, signal, secrets)
  }

  async exportSessionState(): Promise<WebSessionState> {
    const context = this.browser.context
    const cookies = await context.cookies()
    const origins = new Map<string, WebSessionState['origins'][number]>()
    for (const page of await context.pages()) {
      const origin = await page.evaluate<
        WebSessionState['origins'][number] | undefined
      >(localStorageExportScript)
      if (origin && origin.localStorage.length > 0) {
        origins.set(origin.origin, origin)
      }
    }
    return { version: 1, cookies, origins: [...origins.values()] }
  }

  async importSessionState(state: WebSessionState): Promise<void> {
    const context = this.browser.context
    if (state.cookies.length > 0) await context.addCookies(state.cookies)
    if (state.origins.length > 0) {
      await context.addInitScript(localStorageRestoreScript(state.origins))
    }
  }

  async startRecording(path: string): Promise<void> {
    if (this.recording) await this.recording.stop()
    this.recording = await startWebRecording({
      path,
      captureFrame: () => this.screenshot({ format: 'jpeg', fullPage: false }),
    })
  }

  async stopRecording() {
    const active = this.recording
    this.recording = undefined
    if (!active) throw new Error('Web recording was not started')
    return active.stop()
  }

  readIsolationState(): Promise<WebIsolationState> {
    return readStagehandIsolation(this.browser.context)
  }

  async consumeEvidence() {
    return this.evidence.collect(await this.instrumentPages())
  }

  async close(): Promise<void> {
    const active = this.recording
    this.recording = undefined
    if (active) await active.discard()
    const viewport = this.viewportHandle
    this.viewportHandle = undefined
    if (viewport) await viewport.close()
    if (!this.viewportClosed) {
      this.viewportClosed = true
      this.viewport?.onViewport({ kind: 'closed' })
    }
  }
}

export async function createStagehandAutomation(
  browser: StagehandBrowser,
  stagehand: Stagehand,
  timeouts: StagehandTimeouts,
  evidence: ReturnType<typeof createWebEvidenceCollector>,
  viewport?: {
    options: BrowserOptions
    onViewport: (viewport: WebLiveViewport) => void
    signal?: AbortSignal
  },
): Promise<WebAutomation> {
  return new StagehandAutomation(
    browser,
    stagehand,
    timeouts,
    evidence,
    viewport,
  ).initialize()
}
