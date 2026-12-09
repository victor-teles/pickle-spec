import { z } from 'zod'

const providerMessageLimit = 200

export interface ModelRequest {
  url: string
  headers: Record<string, string>
  body: unknown
  timeoutMs: number
}

export interface ModelResponse {
  ok: boolean
  status: number
  /** Parsed JSON body, or undefined when the body is not JSON. */
  json: unknown
  /** The provider's own error message, bounded and with the key removed. */
  providerMessage?: string
}

/** The provider's own error message, from the common error body shapes. */
const providerErrorSchema = z.union([
  z
    .object({ error: z.object({ message: z.string() }) })
    .transform(({ error }) => error.message),
  z.object({ error: z.string() }).transform(({ error }) => error),
  z.object({ message: z.string() }).transform(({ message }) => message),
])

/** Where a request went, without path, query, or credentials. */
export function endpointOrigin(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return 'an invalid URL'
  }
}

function boundedMessage(raw: string, secret: string | undefined): string {
  const redacted = secret ? raw.replaceAll(secret, '<redacted>') : raw
  return redacted.length <= providerMessageLimit
    ? redacted
    : `${redacted.slice(0, providerMessageLimit - 1)}…`
}

/**
 * Sends one JSON request to a model provider. Network failures and timeouts
 * become errors that name the endpoint's origin only. `secret` is removed
 * from any provider message.
 */
export async function postModelRequest(
  fetchModel: typeof fetch,
  request: ModelRequest,
  secret?: string,
): Promise<ModelResponse> {
  let response: Response
  try {
    response = await fetchModel(request.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(request.timeoutMs),
    })
  } catch {
    // The underlying error can echo the full URL; report only its origin.
    throw new Error(
      `Could not reach the model endpoint at ${endpointOrigin(request.url)}`,
    )
  }
  const json: unknown = await response.json().catch(() => {})
  const providerError = response.ok
    ? undefined
    : providerErrorSchema.safeParse(json)
  return {
    ok: response.ok,
    status: response.status,
    json,
    providerMessage: providerError?.success
      ? boundedMessage(providerError.data, secret)
      : undefined,
  }
}

/** An error for a failed model response; it never contains the key. */
export function modelHttpError(
  response: ModelResponse,
  endpoint: string,
): Error {
  const detail = response.providerMessage ? `: ${response.providerMessage}` : ''
  return new Error(
    `The model endpoint at ${endpointOrigin(endpoint)} answered HTTP ${response.status}${detail}`,
  )
}
