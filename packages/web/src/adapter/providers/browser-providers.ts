import {
  browserbase,
  localBrowser,
  type StagehandBrowser,
} from '@browserbasehq/stagehand'
import type { EnvironmentDiagnostic } from '@pickle-spec/runner'
import { requiredValue } from '../../required-value'
import {
  type BrowserOptions,
  browserProviderId,
  builtInBrowserProviderIds,
  cdpEndpointOrigin,
  type WebAdapterOptions,
} from '../configuration/web-options'
import type { WebEnvironmentRuntime } from '../configuration/web-environment'
import type {
  BrowserProvider,
  BrowserProviderCheckContext,
  BrowserProviderOptions,
  BrowserProviderRegistry,
} from './browser-provider'

/** A Stagehand browser and how to give it back. */
export interface LaunchedBrowser {
  browser: StagehandBrowser
  /** Closes the browser, then releases the provider's remote session. */
  close(): Promise<void>
}

/** How Pickle opens and checks one browser provider, built in or custom. */
export interface ResolvedBrowserProvider {
  id: string
  launch(
    options: BrowserOptions,
    signal?: AbortSignal,
  ): Promise<LaunchedBrowser>
  diagnose(
    options: WebAdapterOptions,
    runtime: WebEnvironmentRuntime,
  ): Promise<EnvironmentDiagnostic>
}

function stagehandOwned(browser: StagehandBrowser): LaunchedBrowser {
  return { browser, close: () => browser.close() }
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

const localProvider: ResolvedBrowserProvider = {
  id: 'local',
  async launch(options) {
    return stagehandOwned(
      await localBrowser.launch({ headless: options.headless ?? true }),
    )
  },
  async diagnose(options, runtime) {
    let browser: { close(): Promise<void> } | undefined
    try {
      browser = await runtime.launchLocalBrowser({
        headless: options.browser?.headless ?? true,
      })
      await browser.close()
      return {
        id: 'web.local-browser',
        kind: 'ready',
        message: 'Local Chrome or Chromium launched and closed successfully',
      }
    } catch (reason) {
      if (browser) await browser.close().catch(() => {})
      return blockedLocalBrowser(reason)
    }
  },
}

function blockedLocalBrowser(cause: unknown): EnvironmentDiagnostic {
  return {
    id: 'web.local-browser',
    kind: 'blocked',
    message: `Local Chrome or Chromium could not launch: ${errorMessage(cause)}`,
    remediation: [
      {
        summary:
          'Install a Stagehand-compatible Chrome or Chromium browser, or configure Browserbase or CDP, then run pickle doctor again.',
      },
    ],
  }
}

const cdpProvider: ResolvedBrowserProvider = {
  id: 'cdp',
  async launch(options) {
    const cdpUrl = requiredValue(
      options.cdpUrl,
      'web.browser.provider cdp requires web.browser.cdpUrl',
    )
    try {
      return stagehandOwned(
        await localBrowser.connect({
          cdpUrl,
          extensionId: options.cdpExtensionId,
        }),
      )
    } catch {
      // The underlying error can echo the tokenized CDP URL; report only its origin.
      throw new Error(
        `Could not connect to web.browser.cdpUrl at ${cdpEndpointOrigin(cdpUrl) ?? 'an invalid URL'}. ` +
          'Check that the browser is running with remote debugging enabled.',
      )
    }
  },
  async diagnose() {
    return {
      id: 'web.cdp',
      kind: 'ready',
      message: 'CDP configuration is valid; connectivity was not tested',
    }
  },
}

const browserbaseProvider: ResolvedBrowserProvider = {
  id: 'browserbase',
  async launch(options) {
    return stagehandOwned(
      await browserbase.launch({
        apiKey:
          options.browserbaseApiKey ??
          requiredValue(
            process.env.BROWSERBASE_API_KEY,
            'Browserbase requires an API key. Set BROWSERBASE_API_KEY or web.browser.browserbaseApiKey.',
          ),
        projectId:
          options.browserbaseProjectId ??
          requiredValue(
            process.env.BROWSERBASE_PROJECT_ID,
            'Browserbase requires a project ID. Set BROWSERBASE_PROJECT_ID or web.browser.browserbaseProjectId.',
          ),
      }),
    )
  },
  async diagnose() {
    return {
      id: 'web.browserbase',
      kind: 'ready',
      message:
        'Browserbase configuration is valid; connectivity was not tested',
    }
  },
}

const builtInProviders = new Map<string, ResolvedBrowserProvider>(
  [localProvider, cdpProvider, browserbaseProvider].map((provider) => [
    provider.id,
    provider,
  ]),
)

const urlPattern = /\b(?:https?|wss?):\/\/[^\s'"<>()]+/gi
// Short values would redact ordinary words; credentials are longer.
const minimumRedactedLength = 6

/**
 * Removes what a provider error can leak: credential values and URLs, which
 * may carry a session token. A URL is reduced to its origin.
 */
export function redactProviderText(
  text: string,
  credentials: Readonly<Record<string, string>>,
): string {
  const values = Object.values(credentials)
    .filter((value) => value.length >= minimumRedactedLength)
    .toSorted((left, right) => right.length - left.length)
  const withoutCredentials = values.reduce(
    (redacted, value) => redacted.replaceAll(value, '<redacted>'),
    text,
  )
  return withoutCredentials.replace(
    urlPattern,
    (url) => cdpEndpointOrigin(url) ?? '<url>',
  )
}

async function providerCredentials(
  id: string,
  provider: BrowserProvider,
  registry: BrowserProviderRegistry,
): Promise<Record<string, string>> {
  const credentials: Record<string, string> = {}
  for (const name of provider.credentials ?? []) {
    const resolved = registry.credential
      ? await registry.credential(name)
      : process.env[name]
    const value = resolved?.trim()
    if (!value) {
      throw new Error(
        `Browser provider "${id}" requires ${name}. Set ${name} in the environment or .env, ` +
          'or declare it under secrets and store it in pickle studio → Settings → Credentials.',
      )
    }
    credentials[name] = value
  }
  return credentials
}

function providerOptions(
  id: string,
  provider: BrowserProvider,
  options: BrowserProviderOptions | undefined,
): BrowserProviderOptions {
  const value = options ?? {}
  if (!provider.parseOptions) return value
  try {
    return provider.parseOptions(value)
  } catch (error) {
    throw new Error(
      `web.browser.providerOptions are invalid for browser provider "${id}": ${errorMessage(error)}`,
      { cause: error },
    )
  }
}

async function attach(
  id: string,
  cdpUrl: string,
  extensionId: string | undefined,
): Promise<StagehandBrowser> {
  const origin = cdpEndpointOrigin(cdpUrl)
  if (origin === undefined) {
    throw new Error(
      `Browser provider "${id}" returned an invalid CDP endpoint; expected an absolute HTTP(S) or WS(S) URL.`,
    )
  }
  try {
    return await localBrowser.connect({ cdpUrl, extensionId })
  } catch {
    // The underlying error can echo the tokenized CDP URL; report only its origin.
    throw new Error(
      `Could not connect to browser provider "${id}" at ${origin}. ` +
        'Check that the remote browser accepts Chrome DevTools Protocol connections.',
    )
  }
}

/**
 * Builds the recorded connect failure. It carries no `cause`: the provider's
 * own error can hold the session token or a credential.
 */
function connectError(
  id: string,
  cause: unknown,
  credentials: Readonly<Record<string, string>>,
): Error {
  return new Error(
    `Browser provider "${id}" could not open a browser: ${redactProviderText(errorMessage(cause), credentials)}`,
  )
}

function customProvider(
  id: string,
  provider: BrowserProvider,
  registry: BrowserProviderRegistry,
): ResolvedBrowserProvider {
  return {
    id,
    async launch(options, signal) {
      const credentials = await providerCredentials(id, provider, registry)
      const context = {
        options: providerOptions(id, provider, options.providerOptions),
        credentials,
        headless: options.headless ?? true,
        signal,
      }
      let session: Awaited<ReturnType<typeof provider.connect>>
      try {
        session = await provider.connect(context)
      } catch (cause) {
        throw connectError(id, cause, credentials)
      }
      let released = false
      const release = async () => {
        if (released) return
        released = true
        await session.close?.()
      }
      try {
        signal?.throwIfAborted()
        const browser = await attach(id, session.cdpUrl, session.extensionId)
        return {
          browser,
          async close() {
            try {
              await browser.close()
            } finally {
              await release()
            }
          },
        }
      } catch (error) {
        await release().catch(() => {})
        throw error
      }
    },
    async diagnose(options) {
      const remediation =
        'Fix the browser provider credentials, options, or account named above, then run pickle doctor again.'
      let credentials: Record<string, string> = {}
      let context: BrowserProviderCheckContext
      try {
        credentials = await providerCredentials(id, provider, registry)
        context = {
          options: providerOptions(
            id,
            provider,
            options.browser?.providerOptions,
          ),
          credentials,
        }
      } catch (error) {
        return blockedProvider(errorMessage(error), remediation)
      }
      let status: string | void
      try {
        status = await provider.check?.(context)
      } catch (error) {
        return blockedProvider(
          redactProviderText(
            `Browser provider "${id}" is not ready: ${errorMessage(error)}`,
            credentials,
          ),
          remediation,
        )
      }
      return {
        id: 'web.browser-provider',
        kind: 'ready',
        message: status
          ? `Browser provider "${id}": ${redactProviderText(status, credentials)}`
          : `Browser provider "${id}" credentials and options are valid; connectivity was not tested`,
      }
    },
  }
}

function blockedProvider(
  message: string,
  remediation: string,
): EnvironmentDiagnostic {
  return {
    id: 'web.browser-provider',
    kind: 'blocked',
    message,
    remediation: [{ summary: remediation }],
  }
}

function availableProviderIds(registry: BrowserProviderRegistry): string[] {
  return [
    ...builtInBrowserProviderIds,
    ...Object.keys(registry.providers ?? {}),
  ]
}

/**
 * Finds the provider a profile selects. A built-in id always wins; an id that
 * is neither built in nor registered is a configuration error.
 */
export function resolveBrowserProvider(
  options: BrowserOptions | undefined,
  registry: BrowserProviderRegistry = {},
): ResolvedBrowserProvider {
  const id = browserProviderId(options)
  const builtIn = builtInProviders.get(id)
  if (builtIn) return builtIn
  const providers = registry.providers ?? {}
  const provider = Object.hasOwn(providers, id) ? providers[id] : undefined
  if (!provider) {
    throw new Error(
      `web.browser.provider "${id}" is not available. ` +
        `Available providers: ${availableProviderIds(registry).join(', ')}. ` +
        'Register a custom provider under browserProviders in pickle.extensions.ts.',
    )
  }
  return customProvider(id, provider, registry)
}

/** Runs the selected provider's readiness check; an unknown id is blocked. */
export async function diagnoseBrowserProvider(
  options: WebAdapterOptions,
  runtime: WebEnvironmentRuntime,
  registry: BrowserProviderRegistry = {},
): Promise<EnvironmentDiagnostic> {
  let provider: ResolvedBrowserProvider
  try {
    provider = resolveBrowserProvider(options.browser, registry)
  } catch (error) {
    return blockedProvider(
      errorMessage(error),
      'Choose an available provider, or register yours under browserProviders in pickle.extensions.ts, then run pickle doctor again.',
    )
  }
  return provider.diagnose(options, runtime)
}

/** Opens the browser of the provider the options select. */
export async function launchStagehandBrowser(
  options: BrowserOptions,
  registry?: BrowserProviderRegistry,
  signal?: AbortSignal,
): Promise<LaunchedBrowser> {
  return resolveBrowserProvider(options, registry).launch(options, signal)
}
