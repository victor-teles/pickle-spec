import {
  StagehandCreateOptionsSchema,
  Stagehand,
  type StagehandCreateOptions,
} from '@browserbasehq/stagehand'
import {
  createWebEvidenceCollector,
  installWebEvidenceScript,
} from '../../evidence/web-evidence'
import {
  defaultWebActionTimeoutMs,
  defaultWebNavigationTimeoutMs,
} from '../../execution-cache/web-execution-cache'
import {
  type BrowserOptions,
  defaultModelName,
} from '../configuration/web-options'
import { openAICompatibleClient } from '../models/openai-compatible'
import type { BrowserProviderRegistry } from '../providers/browser-provider'
import {
  type LaunchedBrowser,
  launchStagehandBrowser,
} from '../providers/browser-providers'
import { abortError } from './abort'
import {
  createStagehandAutomation,
  type StagehandTimeouts,
} from './stagehand-automation'
import { applyStagehandFidelity } from './stagehand-fidelity'
import type {
  WebAutomationFactory,
  WebBrowserProcess,
  WebClientContext,
} from './web-automation'

const defaultDomSettleTimeoutMs = 3_000
const defaultObserveTimeoutMs = 10_000

type StagehandViewport = NonNullable<
  Parameters<typeof createStagehandAutomation>[4]
>

type StagehandBrowser = LaunchedBrowser['browser']
type WebEvidenceCollector = ReturnType<typeof createWebEvidenceCollector>

/** Parses a `provider/model` name and key into Stagehand's model configuration. */
export function stagehandModelConfig(
  modelName: string | undefined,
  apiKey: string | undefined,
) {
  return StagehandCreateOptionsSchema.shape.model.unwrap().options[0].parse({
    modelName: modelName ?? defaultModelName,
    apiKey,
  })
}

/**
 * Stagehand's model for resolved browser options: a client model for an
 * OpenAI-compatible endpoint (`web.browser.model`), otherwise a supported
 * `provider/model` name.
 */
export function stagehandModelFor(
  browser: BrowserOptions,
): NonNullable<StagehandCreateOptions['model']> {
  if (browser.model) {
    return openAICompatibleClient({
      name: browser.model.name,
      baseURL: browser.model.baseURL,
      apiKey: browser.modelApiKey,
    })
  }
  return stagehandModelConfig(browser.modelName, browser.modelApiKey)
}

function stagehandModel(context: WebClientContext, defaults: BrowserOptions) {
  const model = context.browser.model ?? defaults.model
  return stagehandModelFor({
    model,
    modelName: model
      ? undefined
      : (context.browser.modelName ?? defaults.modelName),
    modelApiKey: context.browser.modelApiKey ?? defaults.modelApiKey,
  })
}

function stagehandCreateOptions(
  browser: StagehandCreateOptions['browser'],
  context: WebClientContext,
  defaults: BrowserOptions,
): StagehandCreateOptions {
  const selfHeal = context.browser.selfHeal ?? defaults.selfHeal ?? true
  const domSettleTimeoutMs =
    context.browser.domSettleTimeoutMs ??
    defaults.domSettleTimeoutMs ??
    defaultDomSettleTimeoutMs
  const cache = context.browser.cache ?? defaults.cache
  const createOptions: StagehandCreateOptions = {
    browser,
    logging: { level: 'off', format: 'json' },
    selfHeal,
    domSettleTimeoutMs,
  }
  if (context.mode !== 'replay') {
    createOptions.model = stagehandModel(context, defaults)
  }
  if (cache !== undefined) createOptions.cache = cache
  return createOptions
}

async function installEvidenceScript(
  browser: StagehandBrowser,
  evidence: WebEvidenceCollector,
): Promise<boolean> {
  try {
    await browser.context.addInitScript(installWebEvidenceScript)
    return true
  } catch (error) {
    evidence.recordAdapterFailure(
      'Browser evidence initialization failed',
      error,
    )
    return false
  }
}

async function closeQuietly(close: () => Promise<void>): Promise<void> {
  try {
    await close()
  } catch {}
}

function stagehandViewport(
  context: WebClientContext,
): StagehandViewport | undefined {
  if (!context.onLiveViewport) return undefined
  return {
    options: context.browser,
    onViewport: context.onLiveViewport,
    signal: context.signal,
  }
}

async function closeStagehandClient(
  launched: LaunchedBrowser,
  stagehand: Stagehand | undefined,
): Promise<void> {
  await Promise.all([
    stagehand ? closeQuietly(() => stagehand.close()) : Promise.resolve(),
    closeQuietly(() => launched.close()),
  ])
}

function stagehandClient(
  launched: LaunchedBrowser,
  options: BrowserOptions,
): WebBrowserProcess {
  const { browser } = launched
  let stagehand: Stagehand | undefined
  let stagehandCreation: Promise<Stagehand> | undefined
  let closed = false
  let evidenceScriptInstalled = false

  async function acceptCreatedStagehand(
    created: Stagehand,
    signal?: AbortSignal,
  ): Promise<Stagehand> {
    if (!closed && !signal?.aborted) return created
    await created.close().catch(() => {})
    throw abortError()
  }

  async function ensureStagehand(
    context: WebClientContext,
  ): Promise<Stagehand> {
    if (stagehand) return stagehand
    if (closed || context.signal?.aborted) throw abortError()
    const creation =
      stagehandCreation ??
      Stagehand.create(stagehandCreateOptions(browser, context, options))
    stagehandCreation = creation
    try {
      stagehand = await acceptCreatedStagehand(await creation, context.signal)
      return stagehand
    } finally {
      stagehandCreation = undefined
    }
  }

  async function openContext(context: WebClientContext) {
    if (context.signal?.aborted) throw abortError()
    const activeStagehand = await ensureStagehand(context)
    await applyStagehandFidelity(browser.context, context.fidelity)
    const evidence = createWebEvidenceCollector()
    if (!evidenceScriptInstalled) {
      evidenceScriptInstalled = await installEvidenceScript(browser, evidence)
    }
    return createStagehandAutomation(
      browser,
      activeStagehand,
      stagehandTimeouts(context, options),
      evidence,
      stagehandViewport(context),
    )
  }

  async function close(): Promise<void> {
    closed = true
    const activeStagehand = stagehand
    stagehand = undefined
    await closeStagehandClient(launched, activeStagehand)
  }

  return { openContext, close }
}

function stagehandTimeouts(
  context: WebClientContext,
  options: BrowserOptions,
): StagehandTimeouts {
  return {
    navigationTimeoutMs:
      context.browser.navigationTimeoutMs ??
      options.navigationTimeoutMs ??
      defaultWebNavigationTimeoutMs,
    observeTimeoutMs:
      context.browser.observeTimeoutMs ??
      options.observeTimeoutMs ??
      defaultObserveTimeoutMs,
    actTimeoutMs:
      context.browser.actTimeoutMs ??
      options.actTimeoutMs ??
      defaultWebActionTimeoutMs,
  }
}

/** The built-in factory; `registry` adds custom browser providers. */
export function createStagehandFactory(
  registry?: BrowserProviderRegistry,
): WebAutomationFactory {
  return {
    async launch({ browser: options, signal }) {
      if (signal?.aborted) throw abortError()
      return stagehandClient(
        await launchStagehandBrowser(options, registry, signal),
        options,
      )
    },
  }
}

export const stagehandFactory = createStagehandFactory()
