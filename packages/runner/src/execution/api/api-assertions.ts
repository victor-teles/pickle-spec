import {
  type ApiJsonLiteral,
  type ApiJsonPathSegment,
  type ApiStep,
  apiSchemaPath,
} from '@pickle-spec/spec'
import { z } from 'zod'
import type { ApiResponse } from './api-http'
import { loadApiJsonSchema } from './api-json-schema'

type JsonValue = z.core.util.JSONType
type ApiCheck = Exclude<ApiStep, { kind: 'header' | 'request' }>

/** Characters of the response body shown in a failure message. */
export const apiExcerptLimit = 1_000
const maxSchemaIssues = 5

export interface ApiCheckContext {
  projectRoot: string
  specificationUri: string
}

/** A check passed (undefined) or failed with this message. */
type CheckResult = string | undefined

export function responseExcerpt(response: ApiResponse): string {
  if (response.body.length === 0) return '(empty body)'
  return response.body.length <= apiExcerptLimit
    ? response.body
    : `${response.body.slice(0, apiExcerptLimit)}… (${response.body.length} characters)`
}

function responseLabel(response: ApiResponse): string {
  return `${response.method} ${response.url}`
}

function failure(response: ApiResponse, message: string): string {
  return `${message} (${responseLabel(response)}). Response body: ${responseExcerpt(response)}`
}

function parsedJson(response: ApiResponse): JsonValue | undefined {
  try {
    const value: JsonValue = JSON.parse(response.body)
    return value
  } catch {
    return undefined
  }
}

function statusLine(response: ApiResponse): string {
  return `${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
}

function checkStatus(
  response: ApiResponse,
  check: Extract<ApiCheck, { kind: 'status' }>,
): CheckResult {
  const matches = check.statusClass
    ? Math.floor(response.status / 100) === check.status
    : response.status === check.status
  if (matches) return undefined
  const expected = check.statusClass ? `${check.status}xx` : `${check.status}`
  return failure(
    response,
    `Expected response status ${expected} but received ${statusLine(response)}`,
  )
}

function childValue(
  value: JsonValue,
  segment: ApiJsonPathSegment,
): JsonValue | undefined {
  if (Array.isArray(value)) {
    return Number.isInteger(segment) ? value[Number(segment)] : undefined
  }
  if (!(value instanceof Object) || Number.isInteger(segment)) return undefined
  return Object.hasOwn(value, segment) ? value[segment] : undefined
}

function valueAt(
  value: JsonValue,
  path: readonly ApiJsonPathSegment[],
): JsonValue | undefined {
  let current: JsonValue | undefined = value
  for (const segment of path) {
    if (current === undefined) return undefined
    current = childValue(current, segment)
  }
  return current
}

function sameLiteral(actual: JsonValue, expected: ApiJsonLiteral): boolean {
  return !(actual instanceof Object) && actual === expected
}

function checkJson(
  response: ApiResponse,
  check: Extract<ApiCheck, { kind: 'json' }>,
): CheckResult {
  const json = parsedJson(response)
  if (json === undefined) {
    return failure(
      response,
      `The response body is not JSON (content type ${response.contentType ?? 'not set'})`,
    )
  }
  const actual = valueAt(json, check.path)
  if (actual === undefined) {
    return failure(
      response,
      `The response JSON has no value at "${check.pathText}"`,
    )
  }
  if (sameLiteral(actual, check.expected)) return undefined
  return failure(
    response,
    `Expected the response JSON at "${check.pathText}" to be ${JSON.stringify(check.expected)} but it is ${JSON.stringify(actual)}`,
  )
}

function checkContains(
  response: ApiResponse,
  check: Extract<ApiCheck, { kind: 'body-contains' }>,
): CheckResult {
  if (response.body.includes(check.text)) return undefined
  return failure(
    response,
    `Expected the response body to contain ${JSON.stringify(check.text)}`,
  )
}

function issuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return 'the body'
  return path
    .map((segment, index) => {
      if (Number.isInteger(segment)) return `[${String(segment)}]`
      return index === 0 ? String(segment) : `.${String(segment)}`
    })
    .join('')
}

async function checkSchema(
  response: ApiResponse,
  check: Extract<ApiCheck, { kind: 'schema' }>,
  context: ApiCheckContext,
): Promise<CheckResult> {
  const schemaPath = apiSchemaPath(context.specificationUri, check.name)
  const schema = await loadApiJsonSchema(context.projectRoot, schemaPath)
  if (!(schema instanceof z.ZodType)) return schema
  const json = parsedJson(response)
  if (json === undefined) {
    return failure(
      response,
      `The response body is not JSON, so it cannot match the "${check.name}" schema`,
    )
  }
  const parsed = schema.safeParse(json)
  if (parsed.success) return undefined
  const issues = parsed.error.issues
  const listed = issues
    .slice(0, maxSchemaIssues)
    .map((issue) => `at ${issuePath(issue.path)}: ${issue.message}`)
  const more =
    issues.length > maxSchemaIssues
      ? `; and ${issues.length - maxSchemaIssues} more`
      : ''
  return failure(
    response,
    `The response body does not match the "${check.name}" schema (${schemaPath}): ${listed.join('; ')}${more}`,
  )
}

/** Runs one response check; returns the failure message, or undefined when it passes. */
export function checkApiResponse(
  response: ApiResponse,
  check: ApiCheck,
  context: ApiCheckContext,
): Promise<CheckResult> | CheckResult {
  switch (check.kind) {
    case 'status':
      return checkStatus(response, check)
    case 'json':
      return checkJson(response, check)
    case 'schema':
      return checkSchema(response, check, context)
    default:
      return checkContains(response, check)
  }
}

export type { ApiCheck }
