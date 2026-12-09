import {
  type ApiStep,
  apiStepOf,
  type ScenarioStep,
  secretHandlePattern,
} from '@pickle-spec/spec'
import type {
  ScenarioAttemptInput,
  StepExecution,
  StepExecutionContext,
  StepTargetSession,
  TargetSessionCompletion,
} from '../run-scenario-types'
import { type ApiCheck, checkApiResponse } from './api-assertions'
import {
  type ApiRequest,
  ApiRequestError,
  type ApiResponse,
  sendApiRequest,
} from './api-http'

/** What API steps need from the attempt: no adapter, no model. */
export interface ApiStepSessionInput {
  specificationUri: string
  projectRoot: string
  baseUrl?: string
  secret(name: string): string | undefined
}

interface ApiSessionState {
  input: ApiStepSessionInput
  headers: Map<string, { name: string; value: string }>
  response?: ApiResponse
}

type RequestStep = Extract<ApiStep, { kind: 'request' }>

export function apiStepSessionInput(
  input: ScenarioAttemptInput,
): ApiStepSessionInput {
  const allowed = new Set(input.scenario.secretNames ?? [])
  return {
    specificationUri: input.specification.source.uri,
    projectRoot: input.api?.projectRoot ?? process.cwd(),
    baseUrl: input.api?.baseUrl,
    secret: (name) =>
      allowed.has(name) ? input.secrets?.value(name) : undefined,
  }
}

function failed(message: string, description?: string): StepExecution {
  return {
    state: 'failed',
    resolvedActions: description ? [{ description }] : [],
    message,
  }
}

/** Replaces `<secret:NAME>` handles at send time; the value is never recorded. */
function bindSecrets(
  value: string,
  input: ApiStepSessionInput,
): { value: string } | { missing: string } {
  let missing: string | undefined
  const bound = value.replaceAll(secretHandlePattern, (handle, name) => {
    const secret = input.secret(String(name))
    if (secret === undefined) {
      missing ??= handle
      return handle
    }
    return secret
  })
  return missing === undefined ? { value: bound } : { missing }
}

function requestUrl(url: string, baseUrl: string | undefined): URL | string {
  let resolved: URL
  if (URL.canParse(url)) resolved = new URL(url)
  else if (baseUrl && URL.canParse(url, baseUrl)) {
    resolved = new URL(url, baseUrl)
  } else {
    return (
      `The request URL "${url}" is relative, but this execution target profile has no base URL. ` +
      'Set web.baseUrl on a web profile or server.url in the configuration, or use an absolute URL.'
    )
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    return `API steps send HTTP(S) requests only; "${url}" uses ${resolved.protocol}`
  }
  return resolved
}

function requestHeaders(
  state: ApiSessionState,
  body: string | undefined,
): Headers | string {
  const headers = new Headers()
  for (const header of state.headers.values()) {
    const bound = bindSecrets(header.value, state.input)
    if ('missing' in bound) {
      return `Request header "${header.name}" uses ${bound.missing}, which has no value in this Test run`
    }
    try {
      headers.set(header.name, bound.value)
    } catch {
      return `Request header "${header.name}" has a value that HTTP does not allow`
    }
  }
  if (body !== undefined && !headers.has('content-type') && isJson(body)) {
    headers.set('content-type', 'application/json')
  }
  return headers
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function prepareRequest(
  state: ApiSessionState,
  step: RequestStep,
): ApiRequest | { message: string } {
  const url = requestUrl(step.url, state.input.baseUrl)
  if (!(url instanceof URL)) return { message: url }
  let body: string | undefined
  if (step.body !== undefined) {
    const bound = bindSecrets(step.body, state.input)
    if ('missing' in bound) {
      return {
        message: `The request body uses ${bound.missing}, which has no value in this Test run`,
      }
    }
    body = bound.value
  }
  const headers = requestHeaders(state, step.body)
  if (!(headers instanceof Headers)) return { message: headers }
  return { method: step.method, url, headers, body }
}

/** Header names only: values may hold secrets and are never recorded. */
function requestSummary(request: ApiRequest): string {
  const names = [...request.headers.keys()]
  return [
    `${request.method} ${request.url.toString()}`,
    names.length > 0 ? `headers: ${names.join(', ')}` : undefined,
    request.body === undefined
      ? undefined
      : `body: ${request.body.length} characters`,
  ]
    .filter((part) => part !== undefined)
    .join('; ')
}

function responseSummary(response: ApiResponse): string {
  return [
    `${response.status} ${response.statusText}`.trim(),
    response.contentType ?? 'no content type',
    `${response.body.length} characters`,
  ].join('; ')
}

async function recordRequest(
  context: StepExecutionContext | undefined,
  request: ApiRequest,
  outcome: { startedAt: string; response?: ApiResponse; message?: string },
) {
  const location = request.url.toString()
  return context?.recordAction?.({
    description: `${request.method} ${location}`,
    startedAt: outcome.startedAt,
    finishedAt: new Date().toISOString(),
    state: outcome.response ? 'passed' : 'failed',
    message: outcome.message,
    target: {
      before: { format: 'summary', summary: requestSummary(request), location },
      after: {
        format: 'summary',
        summary: outcome.response
          ? responseSummary(outcome.response)
          : (outcome.message ?? 'No response'),
        location,
      },
    },
    screenshots: {
      before: { state: 'not-supported' },
      after: { state: 'not-supported' },
    },
  })
}

async function sendRequest(
  state: ApiSessionState,
  step: RequestStep,
  signal: AbortSignal | undefined,
  context: StepExecutionContext | undefined,
): Promise<StepExecution> {
  const request = prepareRequest(state, step)
  if ('message' in request) return failed(request.message)
  const startedAt = new Date().toISOString()
  const label = `${request.method} ${request.url.toString()}`
  let response: ApiResponse
  try {
    response = await sendApiRequest(request, signal)
  } catch (error) {
    if (!(error instanceof ApiRequestError)) throw error
    const message = `Request ${label} failed: ${error.message}`
    const evidence = await recordRequest(context, request, {
      startedAt,
      message,
    })
    return {
      state: 'failed',
      resolvedActions: [{ description: label, evidence }],
      message,
    }
  }
  state.response = response
  const evidence = await recordRequest(context, request, {
    startedAt,
    response,
  })
  const statusLine = `${response.status} ${response.statusText}`.trim()
  return {
    state: 'passed',
    resolvedActions: [
      {
        description: `${label} → ${statusLine} (${response.durationMs} ms)`,
        evidence,
      },
    ],
  }
}

function checkDescription(check: ApiCheck): string {
  switch (check.kind) {
    case 'status':
      return `Check the response status is ${check.status}${check.statusClass ? 'xx' : ''}`
    case 'json':
      return `Check the response JSON at "${check.pathText}"`
    case 'schema':
      return `Check the response body against the "${check.name}" schema`
    default:
      return 'Check the response body contains the expected text'
  }
}

async function runCheck(
  state: ApiSessionState,
  check: ApiCheck,
): Promise<StepExecution> {
  const description = checkDescription(check)
  if (!state.response) {
    return failed(
      'No API response to check. Send a request first, for example: When I send a GET request to "/api/items"',
      description,
    )
  }
  const message = await checkApiResponse(state.response, check, {
    projectRoot: state.input.projectRoot,
    specificationUri: state.input.specificationUri,
  })
  return message === undefined
    ? { state: 'passed', resolvedActions: [{ description }] }
    : failed(message, description)
}

async function executeApiStep(
  state: ApiSessionState,
  api: ApiStep,
  signal: AbortSignal | undefined,
  context: StepExecutionContext | undefined,
): Promise<StepExecution> {
  if (api.kind === 'header') {
    state.headers.set(api.name.toLowerCase(), {
      name: api.name,
      value: api.value,
    })
    return {
      state: 'passed',
      resolvedActions: [{ description: `Set request header ${api.name}` }],
    }
  }
  if (api.kind === 'request') return sendRequest(state, api, signal, context)
  return runCheck(state, api)
}

function completeWith(
  inner: StepTargetSession | undefined,
): (() => Promise<TargetSessionCompletion>) | undefined {
  if (!inner) return async () => ({ inferenceCount: 0 })
  return inner.complete?.bind(inner)
}

/**
 * Runs API steps in the runner, with no model and no browser, and sends
 * every other step to the adapter session. Without an adapter session the
 * Scenario must consist of API steps only.
 */
export function withApiSteps(
  inner: StepTargetSession | undefined,
  input: ApiStepSessionInput,
): StepTargetSession {
  const state: ApiSessionState = { input, headers: new Map() }
  return {
    async executeStep(
      step: ScenarioStep,
      signal?: AbortSignal,
      context?: StepExecutionContext,
    ): Promise<StepExecution> {
      const parsed = apiStepOf(step)
      if (parsed?.kind === 'invalid') return failed(parsed.message)
      if (parsed) return executeApiStep(state, parsed.api, signal, context)
      if (!inner) {
        throw new Error(
          `Step "${step.text}" needs an execution target session, but this Scenario has only API steps`,
        )
      }
      return inner.executeStep(step, signal, context)
    },
    complete: completeWith(inner),
    captureSessionState: inner?.captureSessionState?.bind(inner),
    close: async () => {
      await inner?.close()
    },
  }
}
