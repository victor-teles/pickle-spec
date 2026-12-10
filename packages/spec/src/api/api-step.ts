import type { Scenario, ScenarioStep } from '../parsing/specification'
import { containsSecretHandle } from '../sessions/secret-handles'

export const apiMethods = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
] as const
export type ApiMethod = (typeof apiMethods)[number]

/** One segment of a response JSON path: a property name or an array index. */
export type ApiJsonPathSegment = string | number
export type ApiJsonLiteral = string | number | boolean | null

/** A deterministic HTTP step. It never reaches the model or the browser. */
export type ApiStep =
  | { kind: 'header'; name: string; value: string }
  | { kind: 'request'; method: ApiMethod; url: string; body?: string }
  /** `status` is an exact code, or a class such as 2 for `2xx`. */
  | { kind: 'status'; status: number; statusClass: boolean }
  | { kind: 'schema'; name: string }
  | {
      kind: 'json'
      path: ApiJsonPathSegment[]
      pathText: string
      expected: ApiJsonLiteral
    }
  | { kind: 'body-contains'; text: string }

export type ApiStepParse =
  | { kind: 'api'; api: ApiStep }
  | { kind: 'invalid'; message: string }

const headerPattern =
  /^(?:the\s+)?request\s+header\s+"([^"]*)"\s+is\s+"(.*)"\.?$/i
const requestPattern =
  /^I\s+send\s+an?\s+([A-Za-z]+)\s+request\s+to\s+"([^"]*)"\.?$/i
const statusPattern = /^(?:the\s+)?response\s+status\s+is\s+(\S+?)\.?$/i
const schemaPattern =
  /^(?:the\s+)?response\s+body\s+matches\s+the\s+"([^"]*)"\s+schema\.?$/i
const jsonPattern =
  /^(?:the\s+)?response\s+JSON\s+at\s+"([^"]*)"\s+is\s+(.+?)\.?$/i
const containsPattern = /^(?:the\s+)?response\s+body\s+contains\s+"(.*)"\.?$/i

const headerNamePattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
const schemaNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/
const firstPathSegment = /^(?:([A-Za-z_$][\w$-]*)|\[(\d+)\])/
const nextPathSegment = /^(?:\.([A-Za-z_$][\w$-]*)|\[(\d+)\])/

type Matched = (step: ScenarioStep, match: RegExpMatchArray) => ApiStepParse

interface ApiPhrase {
  pattern: RegExp
  outcome: boolean
  parse: Matched
}

function invalid(message: string): ApiStepParse {
  return { kind: 'invalid', message }
}

function api(step: ApiStep): ApiStepParse {
  return { kind: 'api', api: step }
}

function isApiMethod(value: string): value is ApiMethod {
  return apiMethods.some((method) => method === value)
}

function parseHeader(step: ScenarioStep, match: RegExpMatchArray) {
  const name = (match[1] ?? '').trim()
  const value = match[2] ?? ''
  if (!headerNamePattern.test(name)) {
    return invalid(`Request header name ${JSON.stringify(name)} is not valid`)
  }
  if (
    step.argument?.dataTable !== undefined ||
    step.argument?.docString !== undefined
  ) {
    return invalid('A request header step takes no data table or doc string')
  }
  return api({ kind: 'header', name, value })
}

function parseRequest(step: ScenarioStep, match: RegExpMatchArray) {
  const method = (match[1] ?? '').toUpperCase()
  const url = (match[2] ?? '').trim()
  if (!isApiMethod(method)) {
    return invalid(
      `HTTP method ${JSON.stringify(match[1])} is not supported. Use ${apiMethods.join(', ')}.`,
    )
  }
  if (!url) return invalid('A request step needs a URL or path')
  if (containsSecretHandle(url)) {
    return invalid(
      'Secret handles cannot appear in request URLs; send them in a request header or body',
    )
  }
  if (step.argument?.dataTable !== undefined) {
    return invalid(
      'A request step takes its body as a doc string; set headers with "the request header ... is ..." steps',
    )
  }
  const body = step.argument?.docString
  if (body !== undefined && (method === 'GET' || method === 'HEAD')) {
    return invalid(`A ${method} request cannot have a body`)
  }
  return api(
    body === undefined
      ? { kind: 'request', method, url }
      : { kind: 'request', method, url, body },
  )
}

function parseStatus(_step: ScenarioStep, match: RegExpMatchArray) {
  const value = (match[1] ?? '').toLowerCase()
  const exact = /^[1-5]\d\d$/.test(value)
  const statusClass = /^[1-5]xx$/.test(value)
  if (!exact && !statusClass) {
    return invalid(
      `Response status ${JSON.stringify(match[1])} must be a code from 100 to 599 or a class such as 2xx`,
    )
  }
  return api({
    kind: 'status',
    status: Number(statusClass ? value.slice(0, 1) : value),
    statusClass,
  })
}

function parseSchema(_step: ScenarioStep, match: RegExpMatchArray) {
  const name = match[1] ?? ''
  if (!schemaNamePattern.test(name)) {
    return invalid(
      `Schema name ${JSON.stringify(name)} must start with a letter or digit and use ` +
        'only letters, digits, ".", "_", or "-" (at most 80 characters)',
    )
  }
  return api({ kind: 'schema', name })
}

/** Parses `items[0].name`, `count`, or `[0]` into path segments. */
export function parseApiJsonPath(
  text: string,
): ApiJsonPathSegment[] | undefined {
  const segments: ApiJsonPathSegment[] = []
  let rest = text
  let pattern = firstPathSegment
  while (rest.length > 0) {
    const match = rest.match(pattern)
    if (!match) return undefined
    segments.push(match[1] ?? Number(match[2]))
    rest = rest.slice(match[0].length)
    pattern = nextPathSegment
  }
  return segments.length > 0 ? segments : undefined
}

function jsonLiteral(raw: string): ApiJsonLiteral | undefined {
  try {
    const value: ApiJsonLiteral | object = JSON.parse(raw)
    return value instanceof Object ? undefined : value
  } catch {
    return undefined
  }
}

function parseJson(_step: ScenarioStep, match: RegExpMatchArray) {
  const pathText = (match[1] ?? '').trim()
  const path = parseApiJsonPath(pathText)
  if (!path) {
    return invalid(
      `JSON path ${JSON.stringify(pathText)} is not valid. Use property names and indexes such as "items[0].name"`,
    )
  }
  const raw = (match[2] ?? '').trim()
  const expected = jsonLiteral(raw)
  if (expected === undefined) {
    return invalid(
      `Expected JSON value ${raw} must be a quoted string, a number, true, false, or null`,
    )
  }
  return api({ kind: 'json', path, pathText, expected })
}

function parseContains(_step: ScenarioStep, match: RegExpMatchArray) {
  const text = match[1] ?? ''
  if (!text) return invalid('The expected response text must not be empty')
  return api({ kind: 'body-contains', text })
}

const phrases: readonly ApiPhrase[] = [
  { pattern: headerPattern, outcome: false, parse: parseHeader },
  { pattern: requestPattern, outcome: false, parse: parseRequest },
  { pattern: statusPattern, outcome: true, parse: parseStatus },
  { pattern: schemaPattern, outcome: true, parse: parseSchema },
  { pattern: jsonPattern, outcome: true, parse: parseJson },
  { pattern: containsPattern, outcome: true, parse: parseContains },
]

function matchedPhrase(
  step: ScenarioStep,
): { phrase: ApiPhrase; match: RegExpMatchArray } | undefined {
  const text = step.text.trim()
  for (const phrase of phrases) {
    const match = text.match(phrase.pattern)
    if (match) return { phrase, match }
  }
  return undefined
}

function stepTypeProblem(
  step: ScenarioStep,
  phrase: ApiPhrase,
): string | undefined {
  if (phrase.outcome && step.type !== 'outcome') {
    return 'API response checks must be outcome (Then) steps'
  }
  if (!phrase.outcome && step.type === 'outcome') {
    return 'API requests and request headers must be context (Given) or action (When) steps'
  }
  if (phrase.outcome && containsSecretHandle(step.text)) {
    return 'API response checks cannot use secret handles'
  }
  return undefined
}

/**
 * Recognizes an API step without a model. Requests and headers:
 * `I send a GET request to "/api/items"`,
 * `the request header "Authorization" is "Bearer <secret:API_TOKEN>"`.
 * Response checks: `the response status is 200` (or `2xx`),
 * `the response body matches the "item-list" schema`,
 * `the response JSON at "items[0].name" is "Pickle"`, and
 * `the response body contains "Pickle"`.
 * Returns undefined when the step is not an API step.
 */
export function apiStepOf(step: ScenarioStep): ApiStepParse | undefined {
  const matched = matchedPhrase(step)
  if (!matched) return undefined
  const problem = stepTypeProblem(step, matched.phrase)
  if (problem) return invalid(problem)
  if (
    matched.phrase.outcome &&
    (step.argument?.dataTable !== undefined ||
      step.argument?.docString !== undefined)
  ) {
    return invalid('API response checks take no data table or doc string')
  }
  return matched.phrase.parse(step, matched.match)
}

export function isApiStep(step: ScenarioStep): boolean {
  return matchedPhrase(step) !== undefined
}

/** True when every step of the Scenario is an API step; it needs no browser or device. */
export function isApiOnlyScenario(scenario: Pick<Scenario, 'steps'>): boolean {
  return scenario.steps.length > 0 && scenario.steps.every(isApiStep)
}

/** The request URL of an API request step, when the step is one. */
export function apiRequestUrl(step: ScenarioStep): string | undefined {
  const match = step.text.trim().match(requestPattern)
  return match ? (match[2] ?? '').trim() : undefined
}

/**
 * Project-relative schema path beside the Specification:
 * `features/schemas/item-list.schema.json`.
 */
export function apiSchemaPath(specificationUri: string, name: string): string {
  const uri = specificationUri.replaceAll('\\', '/')
  const slash = uri.lastIndexOf('/')
  const directory = slash >= 0 ? uri.slice(0, slash + 1) : ''
  return `${directory}schemas/${name}.schema.json`
}
