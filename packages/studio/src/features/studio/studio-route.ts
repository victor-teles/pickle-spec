import {
  type ResultInspectionLocation,
  resultInspectorTabs,
} from '../runs/result/result-inspection'

export const runFilterStates = [
  'running',
  'passed',
  'failed',
  'skipped',
  'cancelled',
  'infrastructure-error',
] as const

export type RunFilterState = (typeof runFilterStates)[number]

export type RunsFilters = {
  q?: string
  state?: RunFilterState
  specification?: string
  profile?: string
  suite?: string
}

export const settingsSections = [
  'profiles',
  'credentials',
  'suites',
  'repository',
  'execution-cache',
] as const

export type SettingsSection = (typeof settingsSections)[number]

/** Settings fields that can be linked directly, mapped to their section. */
export const settingsFieldSections = {
  'profile-adapter': 'profiles',
  'web-base-url': 'profiles',
  'web-model': 'profiles',
  'server-command': 'profiles',
  'credential-provider': 'credentials',
  'credential-key': 'credentials',
} as const satisfies Record<string, SettingsSection>

export type SettingsField = keyof typeof settingsFieldSections

function isSettingsField(value: string): value is SettingsField {
  return Object.hasOwn(settingsFieldSections, value)
}

export type ResultArtifactLocation = {
  result: ResultInspectionLocation
  artifactIndex: number
}

export type StudioRoute =
  | { kind: 'specifications' }
  | { kind: 'specification'; specificationId: string }
  | {
      kind: 'scenario'
      specificationId: string
      scenarioId: string
    }
  | { kind: 'specification-edit'; specificationId: string }
  | { kind: 'settings'; section?: SettingsSection; field?: SettingsField }
  | { kind: 'runs'; filters: RunsFilters }
  | {
      kind: 'run'
      runId: string
      location?: ResultInspectionLocation
    }
  | { kind: 'result'; location: ResultInspectionLocation }
  | { kind: 'artifact'; location: ResultArtifactLocation }
  | { kind: 'not-found' }

const specificationRoutePattern = /^\/specifications\/([^/]+)$/
const specificationEditRoutePattern = /^\/specifications\/([^/]+)\/edit$/
const scenarioRoutePattern = /^\/specifications\/([^/]+)\/scenarios\/([^/]+)$/
const runRoutePattern = /^\/runs\/([^/]+)$/
const resultRoutePattern =
  /^\/runs\/([^/]+)\/results\/([^/]+)\/scenarios\/([^/]+)(?:\/examples\/([^/]+))?\/profiles\/([^/]+)\/attempts\/([^/]+)(?:\/artifacts\/([^/]+))?$/

export function parseStudioRoute(input: string): StudioRoute {
  let url: URL
  try {
    url = new URL(input, 'http://studio.local')
  } catch {
    return { kind: 'not-found' }
  }
  if (url.pathname === '/') return { kind: 'specifications' }
  if (url.pathname === '/runs') {
    return { kind: 'runs', filters: parseRunsFilters(url.searchParams) }
  }
  if (url.pathname === '/settings') return parseSettingsRoute(url.hash)

  const editMatch = url.pathname.match(specificationEditRoutePattern)
  if (editMatch) return parseSpecificationEditRoute(editMatch)

  const scenarioMatch = url.pathname.match(scenarioRoutePattern)
  if (scenarioMatch) return parseScenarioRoute(scenarioMatch)

  const specificationMatch = url.pathname.match(specificationRoutePattern)
  if (specificationMatch) return parseSpecificationRoute(specificationMatch)

  const resultMatch = url.pathname.match(resultRoutePattern)
  if (resultMatch) return parseResultRoute(resultMatch, url.searchParams)

  const runMatch = url.pathname.match(runRoutePattern)
  if (runMatch) return parseRunRoute(runMatch, url.searchParams)
  return { kind: 'not-found' }
}

export function studioRouteHref(
  route: Exclude<StudioRoute, { kind: 'not-found' }>,
): string {
  if (route.kind === 'specifications') return '/'
  if (route.kind === 'specification') {
    return `/specifications/${encodeURIComponent(route.specificationId)}`
  }
  if (route.kind === 'scenario') {
    return `/specifications/${encodeURIComponent(route.specificationId)}/scenarios/${encodeURIComponent(route.scenarioId)}`
  }
  if (route.kind === 'specification-edit') {
    return `/specifications/${encodeURIComponent(route.specificationId)}/edit`
  }
  if (route.kind === 'settings') {
    const anchor = route.field ?? route.section
    return anchor ? `/settings#${anchor}` : '/settings'
  }
  if (route.kind === 'runs') {
    const query = runsFilterQuery(route.filters)
    return query ? `/runs?${query}` : '/runs'
  }
  if (route.kind === 'run') return runRouteHref(route)
  if (route.kind === 'result') return resultRouteHref(route.location)
  return artifactRouteHref(route.location)
}

function runRouteHref(route: Extract<StudioRoute, { kind: 'run' }>): string {
  const path = `/runs/${encodeURIComponent(route.runId)}`
  const query = route.location ? resultSelectionQuery(route.location) : ''
  return query ? `${path}?${query}` : path
}

function artifactRouteHref(location: ResultArtifactLocation): string {
  const { result, artifactIndex } = location
  const path = `${resultRoutePath(result)}/artifacts/${artifactIndex}`
  return result.tab ? `${path}?tab=${result.tab}` : path
}

function parseSpecificationRoute(match: RegExpMatchArray): StudioRoute {
  const specificationId = decodeSegment(match[1])
  return specificationId
    ? { kind: 'specification', specificationId }
    : { kind: 'not-found' }
}

function parseSpecificationEditRoute(match: RegExpMatchArray): StudioRoute {
  const specificationId = decodeSegment(match[1])
  return specificationId
    ? { kind: 'specification-edit', specificationId }
    : { kind: 'not-found' }
}

function parseSettingsRoute(hash: string): StudioRoute {
  const requested = hash.replace(/^#/, '')
  if (isSettingsField(requested)) {
    return {
      kind: 'settings',
      section: settingsFieldSections[requested],
      field: requested,
    }
  }
  const section = settingsSections.find((candidate) => candidate === requested)
  return section ? { kind: 'settings', section } : { kind: 'settings' }
}

function parseScenarioRoute(match: RegExpMatchArray): StudioRoute {
  const specificationId = decodeSegment(match[1])
  const scenarioId = decodeSegment(match[2])
  return specificationId && scenarioId
    ? { kind: 'scenario', specificationId, scenarioId }
    : { kind: 'not-found' }
}

function parseRunsFilters(parameters: URLSearchParams): RunsFilters {
  const stateValue = parameters.get('state')
  const state = runFilterStates.find((candidate) => candidate === stateValue)
  return compactFilters({
    q: parameters.get('q') ?? undefined,
    state,
    specification: parameters.get('specification') ?? undefined,
    profile: parameters.get('profile') ?? undefined,
    suite: parameters.get('suite') ?? undefined,
  })
}

function parseRunRoute(
  match: RegExpMatchArray,
  parameters: URLSearchParams,
): StudioRoute {
  const runId = decodeSegment(match[1])
  if (!runId) return { kind: 'not-found' }
  const selection = parseResultSelection(runId, parameters)
  if (selection === 'invalid') return { kind: 'not-found' }
  return selection
    ? { kind: 'run', runId, location: selection }
    : { kind: 'run', runId }
}

function parseResultSelection(
  runId: string,
  parameters: URLSearchParams,
): ResultInspectionLocation | undefined | 'invalid' {
  const identityKeys = [
    'specification',
    'scenario',
    'examplesRow',
    'profile',
    'attempt',
  ]
  if (!identityKeys.some((key) => parameters.has(key))) return undefined
  const specificationUri = parameters.get('specification')
  const scenarioId = parameters.get('scenario')
  const examplesRowId = parameters.get('examplesRow') ?? undefined
  const profileId = parameters.get('profile')
  const attempt = positiveInteger(parameters.get('attempt') ?? undefined)
  if (!specificationUri || !scenarioId || !profileId || !attempt) {
    return 'invalid'
  }
  const requestedTab = parameters.get('tab')
  const tab = resultInspectorTabs.find(
    (candidate) => candidate === requestedTab,
  )
  const location: ResultInspectionLocation = {
    runId,
    specificationUri,
    scenarioId,
    profileId,
    attempt,
  }
  if (examplesRowId) location.examplesRowId = examplesRowId
  if (tab) location.tab = tab
  return location
}

function compactFilters(filters: RunsFilters): RunsFilters {
  return Object.fromEntries(
    Object.entries(filters).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    ),
  )
}

function runsFilterQuery(filters: RunsFilters): string {
  const query = new URLSearchParams()
  if (filters.q) query.set('q', filters.q)
  if (filters.state) query.set('state', filters.state)
  if (filters.specification) {
    query.set('specification', filters.specification)
  }
  if (filters.profile) query.set('profile', filters.profile)
  if (filters.suite) query.set('suite', filters.suite)
  return query.toString()
}

function parseResultRoute(
  match: RegExpMatchArray,
  parameters: URLSearchParams,
): StudioRoute {
  if (hasLegacyResultIdentity(parameters)) {
    return { kind: 'not-found' }
  }
  const runId = decodeSegment(match[1])
  const specificationUri = decodeSegment(match[2])
  const scenarioId = decodeSegment(match[3])
  const examplesRowId = match[4] ? decodeSegment(match[4]) : undefined
  const profileId = decodeSegment(match[5])
  const attempt = positiveInteger(match[6])
  const artifactIndex = match[7] ? nonNegativeInteger(match[7]) : undefined
  if (
    !runId ||
    !specificationUri ||
    !scenarioId ||
    (match[4] && !examplesRowId) ||
    !profileId ||
    attempt === undefined ||
    (match[7] && artifactIndex === undefined)
  ) {
    return { kind: 'not-found' }
  }

  const location: ResultInspectionLocation = {
    runId,
    specificationUri,
    scenarioId,
    profileId,
    attempt,
  }
  if (examplesRowId) location.examplesRowId = examplesRowId
  const requestedTab = parameters.get('tab')
  const tab = resultInspectorTabs.find(
    (candidate) => candidate === requestedTab,
  )
  if (tab) location.tab = tab
  return artifactIndex === undefined
    ? { kind: 'result', location }
    : { kind: 'artifact', location: { result: location, artifactIndex } }
}

function hasLegacyResultIdentity(parameters: URLSearchParams): boolean {
  return parameters.has('specification') || parameters.has('examplesRow')
}

function resultRouteHref(location: ResultInspectionLocation): string {
  const path = resultRoutePath(location)
  return location.tab ? `${path}?tab=${location.tab}` : path
}

function resultSelectionQuery(location: ResultInspectionLocation): string {
  const query = new URLSearchParams({
    specification: location.specificationUri,
    scenario: location.scenarioId,
    profile: location.profileId,
    attempt: String(location.attempt),
  })
  if (location.examplesRowId) query.set('examplesRow', location.examplesRowId)
  if (location.tab) query.set('tab', location.tab)
  return query.toString()
}

function resultRoutePath(location: ResultInspectionLocation): string {
  const examples = location.examplesRowId
    ? `/examples/${encodeURIComponent(location.examplesRowId)}`
    : ''
  return `/runs/${encodeURIComponent(location.runId)}/results/${encodeURIComponent(location.specificationUri)}/scenarios/${encodeURIComponent(location.scenarioId)}${examples}/profiles/${encodeURIComponent(location.profileId)}/attempts/${location.attempt}`
}

function positiveInteger(value: string | undefined): number | undefined {
  const number = nonNegativeInteger(value)
  return number && number > 0 ? number : undefined
}

function nonNegativeInteger(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : undefined
}

function decodeSegment(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}
