import { requiredValue } from '../../required-value'
import {
  requestError,
  type StudioHttpHandler,
  unavailable,
} from '../../server/http'
import { isAuthoringSetupError } from '../documents/authoring-setup-error'
import type { SpecificationWorkspace } from '../documents/documents'
import type { StudioAuthoringGateway } from '../project/project.contracts'
import type { StudioRunStreamEvent } from '../runs/run.contracts'
import type { RunEventHub } from '../runs/run-event-hub'
import type {
  StudioExplorationGateway,
  StudioExplorationStartRefusal,
} from './exploration.contracts'
import {
  explorationStartRequestSchema,
  findingProposeRequestSchema,
} from './exploration.schemas'

interface ExplorationRoutesOptions {
  explorations?: StudioExplorationGateway
  authoring?: StudioAuthoringGateway
  documents: SpecificationWorkspace
  /** Live run events; a started exploration streams like any Test run. */
  events?: RunEventHub
}

const refusalStatus: Record<StudioExplorationStartRefusal, number> = {
  busy: 409,
  remote: 403,
  invalid: 400,
}

const explorationPath = /^\/api\/explorations\/([^/]+)$/
const proposePath = /^\/api\/explorations\/([^/]+)\/findings\/([^/]+)\/propose$/

async function readExploration(
  gateway: StudioExplorationGateway,
  runId: string,
): Promise<Response> {
  const exploration = await gateway.read(runId)
  if (!exploration) {
    return new Response(`Test run ${runId} is not an exploration`, {
      status: 404,
    })
  }
  return Response.json(exploration)
}

/**
 * Proposes a Specification for one finding through the same review-before-
 * write flow as "Describe it": the response is a preview, nothing is written.
 */
async function proposeForFinding(
  options: ExplorationRoutesOptions,
  gateway: StudioExplorationGateway,
  request: Request,
  match: RegExpMatchArray,
): Promise<Response> {
  if (!options.authoring?.propose) {
    return unavailable('AI assistance is unavailable')
  }
  const runId = decodeURIComponent(requiredValue(match[1]))
  const findingId = decodeURIComponent(requiredValue(match[2]))
  const parsed = findingProposeRequestSchema.safeParse(
    await request.json().catch(() => ({})),
  )
  if (!parsed.success) return requestError(parsed.error)
  const prompt = await gateway.proposalRequest(runId, findingId)
  if (!prompt) {
    return new Response(`Finding ${findingId} was not found in ${runId}`, {
      status: 404,
    })
  }
  try {
    return Response.json(
      await options.documents.propose({
        prompt,
        uri: parsed.data.uri,
        author: options.authoring.propose,
      }),
    )
  } catch (error) {
    if (isAuthoringSetupError(error)) {
      return Response.json(
        { code: error.code, message: error.message },
        { status: 412 },
      )
    }
    return requestError(error)
  }
}

/**
 * Starts an exploration through the CLI's code path, behind an explicit
 * confirmation. One Test run at a time: Studio serializes runs, so a start
 * is refused while any run (exploration or not) is active.
 */
async function startExploration(
  options: ExplorationRoutesOptions,
  gateway: StudioExplorationGateway,
  request: Request,
): Promise<Response> {
  if (!gateway.start || !options.events) {
    return unavailable('Starting an exploration is unavailable in this Studio')
  }
  const parsed = explorationStartRequestSchema.safeParse(
    await request.json().catch(() => ({})),
  )
  if (!parsed.success) {
    return new Response(parsed.error.issues[0]?.message ?? 'Invalid request', {
      status: 400,
    })
  }
  const events = options.events
  if (events.activeRunIds().length > 0) {
    return new Response(
      'A Test run is in progress. Wait for it to finish or cancel it before exploring.',
      { status: 409 },
    )
  }
  let runId = ''
  const pending: StudioRunStreamEvent[] = []
  const publish = (event: StudioRunStreamEvent) => {
    if (runId) events.publish(runId, event)
    else pending.push(event)
  }
  try {
    const started = await gateway.start(parsed.data, publish)
    if (started.kind === 'refused') {
      return new Response(started.message, {
        status: refusalStatus[started.reason],
      })
    }
    runId = started.id
    for (const event of pending.splice(0)) events.publish(runId, event)
    events.markActive(runId)
    void started.done.then(
      () => events.finish(started.id),
      () => events.finish(started.id),
    )
    return Response.json({ id: started.id })
  } catch (error) {
    return requestError(error, 500)
  }
}

export function createExplorationRoutes(
  options: ExplorationRoutesOptions,
): StudioHttpHandler {
  return async function handleExplorationRequest(request, url) {
    const propose = url.pathname.match(proposePath)
    const read = url.pathname.match(explorationPath)
    const start =
      url.pathname === '/api/explorations' && request.method === 'POST'
    if (!propose && !read && !start) return null
    if (!options.explorations) {
      return unavailable('Explorations are unavailable in this Studio')
    }
    if (start) return startExploration(options, options.explorations, request)
    if (propose && request.method === 'POST') {
      return proposeForFinding(options, options.explorations, request, propose)
    }
    if (read && request.method === 'GET') {
      return readExploration(
        options.explorations,
        decodeURIComponent(requiredValue(read[1])),
      )
    }
    return null
  }
}
