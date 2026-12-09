import {
  type BrowserOptions,
  resolveBrowserConnection,
} from '../configuration/web-options'
import {
  browserModelLabel,
  browserModelNeedsApiKey,
  resolveBrowserOptions,
} from '../session/web-browser-options'
import {
  endpointOrigin,
  postModelRequest,
  type ModelRequest,
} from './model-http'
import { chatCompletionsUrl } from './openai-compatible'

const checkTimeoutMs = 15_000
const checkPrompt = 'Reply with OK.'

/** What one model check costs; show it before or with the result. */
export const modelCheckCost =
  'One short request per model: about 15 input tokens and a one-word reply. Your provider bills it at its normal rate.'

export type ModelCheckStatus =
  | 'accepted'
  | 'skipped'
  | 'missing-key'
  | 'rejected-key'
  | 'unknown-model'
  | 'failed'

export interface ModelCheckResult {
  status: ModelCheckStatus
  /** The model label, for example `openai/gpt-4.1` or `openai-compatible/llama3.1`. */
  model: string
  /** One sentence for people; it never contains the key. */
  message: string
}

const openAIChatEndpoints = new Map(
  Object.entries({
    openai: 'https://api.openai.com/v1',
    groq: 'https://api.groq.com/openai/v1',
    cerebras: 'https://api.cerebras.ai/v1',
  }),
)

function chatRequest(
  baseURL: string,
  model: string,
  apiKey: string | undefined,
): ModelRequest {
  return {
    url: chatCompletionsUrl(baseURL),
    headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    body: { model, messages: [{ role: 'user', content: checkPrompt }] },
    timeoutMs: checkTimeoutMs,
  }
}

/** The single request that checks a model and its key, per provider. */
function checkRequest(browser: BrowserOptions): ModelRequest {
  const apiKey = browser.modelApiKey
  if (browser.model) {
    return chatRequest(browser.model.baseURL, browser.model.name, apiKey)
  }
  const label = browserModelLabel(browser)
  const separator = label.indexOf('/')
  const provider = label.slice(0, separator)
  const model = label.slice(separator + 1)
  const openAIEndpoint = openAIChatEndpoints.get(provider)
  if (openAIEndpoint) return chatRequest(openAIEndpoint, model, apiKey)
  if (provider === 'anthropic') {
    return {
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'x-api-key': apiKey ?? '',
        'anthropic-version': '2023-06-01',
      },
      body: {
        model,
        max_tokens: 8,
        messages: [{ role: 'user', content: checkPrompt }],
      },
      timeoutMs: checkTimeoutMs,
    }
  }
  if (provider === 'google') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'x-goog-api-key': apiKey ?? '' },
      body: { contents: [{ role: 'user', parts: [{ text: checkPrompt }] }] },
      timeoutMs: checkTimeoutMs,
    }
  }
  throw new Error(`Model provider "${provider}" has no model check`)
}

function failedResult(
  model: string,
  status: number,
  detail: string | undefined,
  keyed: boolean,
): ModelCheckResult {
  const suffix = detail ? `: ${detail}` : '.'
  if (keyed && (status === 401 || status === 403)) {
    return {
      status: 'rejected-key',
      model,
      message: `The provider rejected the API key for model "${model}" (HTTP ${status})${suffix}`,
    }
  }
  if (status === 404) {
    return {
      status: 'unknown-model',
      model,
      message: `The provider does not know model "${model}" (HTTP 404)${suffix}`,
    }
  }
  return {
    status: 'failed',
    model,
    message: `The model check for "${model}" got HTTP ${status}${suffix}`,
  }
}

/**
 * Makes one real, minimal generation request with the profile's model and
 * key (configured, environment, or already resolved from a stored
 * credential), and classifies the answer. See {@link modelCheckCost}.
 */
export async function checkModelAccess(
  browser: BrowserOptions | undefined,
  fetchModel: typeof fetch = fetch,
): Promise<ModelCheckResult> {
  const resolved = resolveBrowserOptions({
    browser,
    requireProviderApiKey: false,
    requiresInference: true,
  })
  const model = browserModelLabel(resolved)
  const keyed = browserModelNeedsApiKey(resolved)
  if (keyed && !resolved.modelApiKey) {
    if (
      !resolved.model &&
      resolveBrowserConnection(resolved).kind === 'browserbase'
    ) {
      return {
        status: 'skipped',
        model,
        message: `Browserbase runs model "${model}" without a local key, so no request was sent.`,
      }
    }
    return {
      status: 'missing-key',
      model,
      message: `No API key for model "${model}", so no request was sent.`,
    }
  }
  let request: ModelRequest
  let response
  try {
    request = checkRequest(resolved)
    response = await postModelRequest(fetchModel, request, resolved.modelApiKey)
  } catch (error) {
    return {
      status: 'failed',
      model,
      message: error instanceof Error ? error.message : String(error),
    }
  }
  if (!response.ok) {
    return failedResult(model, response.status, response.providerMessage, keyed)
  }
  return {
    status: 'accepted',
    model,
    message: keyed
      ? `Model "${model}" answered and accepted the API key.`
      : `Model "${model}" answered at ${endpointOrigin(request.url)}.`,
  }
}
