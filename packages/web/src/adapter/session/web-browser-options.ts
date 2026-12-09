import type { OpenSessionInput } from '@pickle-spec/runner'
import { requiredValue } from '../../required-value'
import {
  type BrowserOptions,
  defaultModelName,
  openAICompatibleModelPrefix,
  resolveBrowserConnection,
  type WebAdapterOptions,
} from '../configuration/web-options'

const providerApiKeyEnvNames = new Map(
  Object.entries({
    openai: ['OPENAI_API_KEY'],
    anthropic: ['ANTHROPIC_API_KEY'],
    google: [
      'GOOGLE_GENERATIVE_AI_API_KEY',
      'GOOGLE_API_KEY',
      'GEMINI_API_KEY',
    ],
    groq: ['GROQ_API_KEY'],
    cerebras: ['CEREBRAS_API_KEY'],
  }),
)

/** Model providers with known API key variables, in display order. */
export function modelApiKeyProviders(): { id: string; variables: string[] }[] {
  return [...providerApiKeyEnvNames].map(([id, variables]) => ({
    id,
    variables: [...variables],
  }))
}

/** Environment variables that can hold the API key for a `provider/model` name. */
export function modelApiKeyEnvNames(modelName: string | undefined): string[] {
  const provider = requiredValue((modelName ?? defaultModelName).split('/')[0])
  return providerApiKeyEnvNames.get(provider) ?? []
}

/**
 * The model a profile uses, as people see it: the `provider/model` name, or
 * `openai-compatible/<name>` for `web.browser.model`. Never includes a URL.
 */
export function browserModelLabel(browser: BrowserOptions | undefined): string {
  if (browser?.model)
    return `${openAICompatibleModelPrefix}${browser.model.name}`
  return browser?.modelName ?? defaultModelName
}

/**
 * Variables that can hold the profile's model key. An OpenAI-compatible
 * endpoint names its own variable with `apiKeyEnv`.
 */
export function browserModelApiKeyEnvNames(
  browser: BrowserOptions | undefined,
): string[] {
  if (browser?.model) {
    return browser.model.apiKeyEnv ? [browser.model.apiKeyEnv] : []
  }
  return modelApiKeyEnvNames(browser?.modelName)
}

/** False for an OpenAI-compatible endpoint without `apiKeyEnv`, such as local Ollama. */
export function browserModelNeedsApiKey(
  browser: BrowserOptions | undefined,
): boolean {
  return !browser?.model || browser.model.apiKeyEnv !== undefined
}

function missingModelApiKeyMessage(browser: BrowserOptions): string {
  const envNames = browserModelApiKeyEnvNames(browser)
  const model = browserModelLabel(browser)
  if (envNames.length === 0) {
    return (
      `Model "${model}" requires an API key. ` +
      'Set web.browser.modelApiKey, or store the key with pickle studio → Settings → Credentials.'
    )
  }
  const alternative = browser.model
    ? 'or store the key under that name with pickle studio → Settings → Credentials.'
    : 'or set web.browser.modelApiKey.'
  return (
    `Model "${model}" requires an API key. ` +
    `Set ${envNames.join(' or ')} in the environment or .env, ${alternative}`
  )
}

function modelApiKey(browser: BrowserOptions | undefined): string | undefined {
  const configured = browser?.modelApiKey?.trim()
  if (configured) return configured
  for (const name of browserModelApiKeyEnvNames(browser)) {
    const value = process.env[name]?.trim()
    if (value) return value
  }
  return undefined
}

interface ResolveBrowserOptionsInput {
  browser: BrowserOptions | undefined
  requireProviderApiKey: boolean
  requiresInference: boolean
}

export function resolveBrowserOptions({
  browser,
  requireProviderApiKey,
  requiresInference,
}: ResolveBrowserOptionsInput): BrowserOptions {
  const resolvedBrowser: BrowserOptions = {
    ...browser,
    modelApiKey: requiresInference ? modelApiKey(browser) : undefined,
  }
  if (
    requireProviderApiKey &&
    requiresInference &&
    browserModelNeedsApiKey(resolvedBrowser) &&
    (resolvedBrowser.model !== undefined ||
      resolveBrowserConnection(resolvedBrowser).kind !== 'browserbase') &&
    !resolvedBrowser.modelApiKey
  ) {
    throw new Error(missingModelApiKeyMessage(resolvedBrowser))
  }
  return resolvedBrowser
}

export function browserOptionsForSession(
  input: OpenSessionInput,
  options: WebAdapterOptions,
  requireProviderApiKey: boolean,
): BrowserOptions {
  const executionMode = input.mode ?? 'adaptive'
  const cacheReplay =
    executionMode === 'replay' && input.executionCache !== undefined
  return resolveBrowserOptions({
    browser: {
      ...options.browser,
      selfHeal:
        executionMode === 'replay'
          ? false
          : (options.browser?.selfHeal ?? true),
    },
    requireProviderApiKey,
    requiresInference: !cacheReplay,
  })
}
