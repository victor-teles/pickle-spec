import type { SessionStateValue } from '@pickle-spec/runner'
import { createStagehandFactory } from '../adapter/automation/stagehand-factory'
import type {
  WebAutomation,
  WebAutomationFactory,
} from '../adapter/automation/web-automation'
import { resolveFidelityPolicy } from '../adapter/configuration/fidelity'
import type { WebAdapterOptions } from '../adapter/configuration/web-options'
import type { BrowserProviderRegistry } from '../adapter/providers/browser-provider'
import { resolveBrowserOptions } from '../adapter/session/web-browser-options'
import { parseWebSessionState } from '../adapter/session/web-session-state'

export interface WebExplorationSession {
  automation: WebAutomation
  close(): Promise<void>
}

async function closeQuietly(close: () => Promise<void>): Promise<void> {
  try {
    await close()
  } catch {}
}

/**
 * Opens one Adaptive browser context for `pickle explore` with the same
 * browser options, fidelity, and automation factory as a web run. A captured
 * session state, when given, is applied before the first navigation.
 */
export async function openWebExplorationSession(input: {
  options: WebAdapterOptions
  factory?: WebAutomationFactory
  /** Custom browser providers for the built-in factory. */
  browserProviders?: BrowserProviderRegistry
  restore?: SessionStateValue
  signal?: AbortSignal
}): Promise<WebExplorationSession> {
  const factory =
    input.factory ?? createStagehandFactory(input.browserProviders)
  const browser = resolveBrowserOptions({
    browser: input.options.browser,
    requireProviderApiKey: input.factory === undefined,
    requiresInference: true,
  })
  const process = await factory.launch({ browser, signal: input.signal })
  let automation: WebAutomation | undefined
  try {
    automation = await process.openContext({
      browser,
      mode: 'adaptive',
      fidelity: resolveFidelityPolicy(input.options),
      signal: input.signal,
    })
    if (input.restore !== undefined) {
      if (!automation.importSessionState) {
        throw new Error(
          'The web automation factory does not implement importSessionState',
        )
      }
      await automation.importSessionState(parseWebSessionState(input.restore))
    }
  } catch (error) {
    const opened = automation
    if (opened) await closeQuietly(() => opened.close())
    await closeQuietly(() => process.close())
    throw error
  }
  const opened = automation
  return {
    automation: opened,
    async close() {
      await closeQuietly(() => opened.close())
      await closeQuietly(() => process.close())
    },
  }
}
