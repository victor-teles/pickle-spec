import {
  isSuiteHealthWindowSize,
  type SuiteHealthQuery,
} from '@pickle-spec/runner/schemas'
import { historyComparisonRequestSchema } from './history.schemas'
import { requiredValue } from '../../required-value'
import {
  requestError,
  routeKey,
  type StudioHttpHandler,
  unavailable,
} from '../../server/http'
import {
  type StudioHistoryGateway,
  type StudioRunReportRequest,
  type StudioRunsIndex,
  studioRunReportDescriptor,
} from './history.contracts'

interface HistoryRoutesOptions {
  activeRunIds(): readonly string[]
  history?: StudioHistoryGateway
}

function historyUnavailable(): Response {
  return unavailable('Test run history is unavailable')
}

async function historyIndex(options: HistoryRoutesOptions): Promise<Response> {
  if (!options.history) return historyUnavailable()
  return Response.json({
    ...(await options.history.list()),
    activeRunIds: [...options.activeRunIds()].toSorted(),
  } satisfies StudioRunsIndex)
}

async function latestResults(options: HistoryRoutesOptions): Promise<Response> {
  if (!options.history) return historyUnavailable()
  return Response.json(await options.history.latestResults())
}

function suiteHealthQuery(url: URL): SuiteHealthQuery | Response {
  const query: SuiteHealthQuery = {}
  const runs = url.searchParams.get('runs')
  if (runs !== null) {
    const size = Number(runs)
    if (!isSuiteHealthWindowSize(size)) {
      return new Response('Suite health window must be 10, 20, or 50 runs', {
        status: 400,
      })
    }
    query.runs = size
  }
  const suite = url.searchParams.get('suite')
  if (suite) query.suite = suite
  const profile = url.searchParams.get('profile')
  if (profile) query.profile = profile
  const revision = url.searchParams.get('revision')
  if (revision) query.revision = revision
  return query
}

async function suiteHealth(
  options: HistoryRoutesOptions,
  url: URL,
): Promise<Response> {
  if (!options.history?.health) {
    return unavailable('Suite health is unavailable')
  }
  const query = suiteHealthQuery(url)
  if (query instanceof Response) return query
  return Response.json(await options.history.health(query))
}

async function compareHistory(
  options: HistoryRoutesOptions,
  request: Request,
): Promise<Response> {
  if (!options.history) return historyUnavailable()
  const parsed = historyComparisonRequestSchema.safeParse(
    await request.json().catch(() => null),
  )
  if (!parsed.success) return requestError(parsed.error)
  const body = parsed.data
  if (!body.baselineRunId || !body.candidateRunId) {
    return new Response('Select two test runs to compare', { status: 400 })
  }
  return Response.json(
    await options.history.compare(body.baselineRunId, body.candidateRunId),
  )
}

async function importHistory(
  options: HistoryRoutesOptions,
  request: Request,
): Promise<Response> {
  if (!options.history) return historyUnavailable()
  try {
    const archive = new Uint8Array(await request.arrayBuffer())
    return Response.json(await options.history.importArchive(archive))
  } catch (error) {
    return requestError(error)
  }
}

async function deleteEligible(
  options: HistoryRoutesOptions,
): Promise<Response> {
  return options.history
    ? Response.json(await options.history.deleteEligible())
    : historyUnavailable()
}

async function pinHistory(
  options: HistoryRoutesOptions,
  request: Request,
  match: RegExpMatchArray,
): Promise<Response> {
  if (!options.history) return historyUnavailable()
  const runId = decodeURIComponent(requiredValue(match[1]))
  if (request.method === 'POST') await options.history.pin(runId)
  else await options.history.unpin(runId)
  return Response.json({ runId, pinned: request.method === 'POST' })
}

async function exportHistory(
  options: HistoryRoutesOptions,
  url: URL,
  match: RegExpMatchArray,
): Promise<Response> {
  if (!options.history) return historyUnavailable()
  const runId = decodeURIComponent(requiredValue(match[1]))
  const format = decodeURIComponent(requiredValue(match[2]))
  const descriptor = studioRunReportDescriptor(format)
  if (!descriptor) return new Response('Not found', { status: 404 })
  try {
    const request: StudioRunReportRequest =
      descriptor.format === 'html'
        ? {
            runId,
            format: 'html',
            htmlArtifacts:
              url.searchParams.get('artifacts') === 'all' ? 'all' : 'failures',
          }
        : { runId, format: descriptor.format }
    const body = await options.history.exportReport(request)
    const responseBody = !(body instanceof Uint8Array)
      ? body
      : new Uint8Array(body).buffer
    return new Response(responseBody, {
      headers: {
        'content-type': descriptor.contentType,
        'content-disposition': `attachment; filename="${runId}${descriptor.filenameSuffix}"`,
      },
    })
  } catch (error) {
    return requestError(error)
  }
}

async function handleHistoryRequest(
  options: HistoryRoutesOptions,
  request: Request,
  url: URL,
) {
  const exactRoutes = new Map(
    Object.entries({
      'GET /api/history': () => historyIndex(options),
      'GET /api/runs': () => historyIndex(options),
      'GET /api/history/latest-results': () => latestResults(options),
      'GET /api/history/health': () => suiteHealth(options, url),
      'POST /api/history/compare': () => compareHistory(options, request),
      'POST /api/history/import': () => importHistory(options, request),
      'POST /api/history/retention': () => deleteEligible(options),
    }),
  )
  const exact = exactRoutes.get(routeKey(request, url))
  if (exact) return exact()

  const pinMatch = url.pathname.match(/^\/api\/history\/([^/]+)\/pin$/)
  if (pinMatch && ['POST', 'DELETE'].includes(request.method)) {
    return pinHistory(options, request, pinMatch)
  }
  const exportMatch = url.pathname.match(/^\/api\/history\/([^/]+)\/([^/]+)$/)
  return exportMatch && request.method === 'GET'
    ? exportHistory(options, url, exportMatch)
    : null
}

export function createHistoryRoutes(
  options: HistoryRoutesOptions,
): StudioHttpHandler {
  return (request, url) => handleHistoryRequest(options, request, url)
}
