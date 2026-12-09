import type { ApiMethod } from '@pickle-spec/spec'

/** Requests that do not answer in this time fail the step. */
export const apiRequestTimeoutMs = 30_000
/** Response bodies larger than this fail the step instead of filling memory. */
export const apiResponseBodyLimitBytes = 5 * 1024 * 1024

export interface ApiRequest {
  method: ApiMethod
  url: URL
  headers: Headers
  body?: string
}

export interface ApiResponse {
  method: ApiMethod
  url: string
  status: number
  statusText: string
  contentType?: string
  body: string
  durationMs: number
}

export class ApiRequestError extends Error {
  override name = 'ApiRequestError'
}

async function readBoundedBody(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (declared > apiResponseBodyLimitBytes) {
    await response.body?.cancel()
    throw new ApiRequestError(
      `The response body is ${declared} bytes; API steps read at most ${apiResponseBodyLimitBytes} bytes`,
    )
  }
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > apiResponseBodyLimitBytes) {
      await reader.cancel()
      throw new ApiRequestError(
        `The response body exceeds ${apiResponseBodyLimitBytes} bytes, the most API steps read`,
      )
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

function timeoutReason(signal: AbortSignal): boolean {
  return signal.aborted && signal.reason instanceof DOMException
    ? signal.reason.name === 'TimeoutError'
    : false
}

/**
 * Sends one HTTP request. Redirects are returned, not followed, so headers
 * never reach another origin. The caller's signal aborts the request; the
 * request limit turns a silent server into a failed step.
 */
export async function sendApiRequest(
  request: ApiRequest,
  signal: AbortSignal | undefined,
): Promise<ApiResponse> {
  const timeout = AbortSignal.timeout(apiRequestTimeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const startedAt = performance.now()
  let response: Response
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: 'manual',
      signal: combined,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeoutReason(timeout)) {
      throw new ApiRequestError(
        `No response within ${apiRequestTimeoutMs / 1000} s`,
      )
    }
    throw new ApiRequestError(
      error instanceof Error ? error.message : String(error),
    )
  }
  const body = await readBoundedBody(response)
  return {
    method: request.method,
    url: request.url.toString(),
    status: response.status,
    statusText: response.statusText,
    contentType: response.headers.get('content-type') ?? undefined,
    body,
    durationMs: Math.round(performance.now() - startedAt),
  }
}
