import { Stagehand } from '@browserbasehq/stagehand'
import { z } from 'zod'
import { abortError, withAbort } from '../adapter/automation/abort'
import { stagehandModelConfig } from '../adapter/automation/stagehand-factory'
import type { BrowserOptions } from '../adapter/configuration/web-options'
import type { BrowserProviderRegistry } from '../adapter/providers/browser-provider'
import { launchStagehandBrowser } from '../adapter/providers/browser-providers'

const defaultAuthoringTimeoutMs = 120_000

const authoredTextSchema = z.object({
  text: z
    .string()
    .describe('The complete requested text, with no surrounding commentary'),
})

export interface WebAuthoringRequest {
  /** Fixed instructions that describe the expected output. */
  systemPrompt: string
  /** The request payload, including the user's text. */
  instruction: string
  signal?: AbortSignal
}

/** Generates text with the model of a web execution target profile. */
export interface WebAuthoringModel {
  generate(request: WebAuthoringRequest): Promise<string>
}

export interface WebAuthoringModelOptions {
  browser: BrowserOptions
  /** Custom browser providers the profile may select. */
  browserProviders?: BrowserProviderRegistry
  timeoutMs?: number
}

async function closeQuietly(close: () => Promise<void>): Promise<void> {
  try {
    await close()
  } catch {}
}

/**
 * Uses the same Stagehand model path as Adaptive web execution. Stagehand
 * runs inference inside a browser, so this attaches to an empty headless
 * page; no application page is opened and no page content is sent.
 */
export function createWebAuthoringModel(
  options: WebAuthoringModelOptions,
): WebAuthoringModel {
  return {
    async generate(request) {
      if (request.signal?.aborted) throw abortError()
      const launched = await launchStagehandBrowser(
        { ...options.browser, headless: true },
        options.browserProviders,
      )
      let stagehand: Stagehand | undefined
      try {
        stagehand = await withAbort(
          Stagehand.create({
            browser: launched.browser,
            logging: { level: 'off', format: 'json' },
            model: stagehandModelConfig(
              options.browser.modelName,
              options.browser.modelApiKey,
            ),
            systemPrompt: request.systemPrompt,
            selfHeal: false,
            cache: false,
          }),
          request.signal,
        )
        const result = await withAbort(
          stagehand.extract(request.instruction, authoredTextSchema, {
            timeout: options.timeoutMs ?? defaultAuthoringTimeoutMs,
          }),
          request.signal,
        )
        return result.data.text
      } finally {
        const active = stagehand
        await Promise.all([
          active ? closeQuietly(() => active.close()) : Promise.resolve(),
          closeQuietly(() => launched.close()),
        ])
      }
    },
  }
}
