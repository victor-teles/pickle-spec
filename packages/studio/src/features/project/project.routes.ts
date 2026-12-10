import { studioRunRequestSchema } from '../runs/run.schemas'
import { StudioConfigConflictError } from './config-conflict'
import {
  studioConfigPatchSchema,
  credentialWriteRequestSchema,
} from './project.schemas'
import {
  requestError,
  routeKey,
  type StudioHttpHandler,
  unavailable,
} from '../../server/http'
import type {
  StudioManagementGateway,
  StudioProject,
} from './project.contracts'

interface ProjectRoutesOptions {
  loadProject(): Promise<StudioProject>
  management?: StudioManagementGateway
}

export function createProjectRoutes(
  options: ProjectRoutesOptions,
): StudioHttpHandler {
  async function saveConfig(request: Request): Promise<Response> {
    if (!options.management) {
      return unavailable('Project configuration is unavailable')
    }
    try {
      const patch = studioConfigPatchSchema.parse(await request.json())
      return Response.json(await options.management.saveConfig(patch))
    } catch (error) {
      if (error instanceof StudioConfigConflictError) {
        return requestError(error, 409)
      }
      return requestError(error)
    }
  }

  async function testCredentials(): Promise<Response> {
    if (!options.management?.testCredentials) {
      return unavailable('Credential checks are unavailable')
    }
    try {
      return Response.json(await options.management.testCredentials())
    } catch (error) {
      return requestError(error)
    }
  }

  async function saveCredential(request: Request): Promise<Response> {
    if (!options.management) return unavailable('Credentials are unavailable')
    try {
      const body = credentialWriteRequestSchema.parse(await request.json())
      return Response.json(
        await options.management.saveCredential({
          name: body.name ?? '',
          secret: body.secret ?? '',
        }),
      )
    } catch (error) {
      return requestError(error)
    }
  }

  async function runReadiness(request: Request): Promise<Response> {
    if (!options.management) {
      const project = await options.loadProject()
      return Response.json(project.readiness ?? { ready: true, reasons: [] })
    }
    try {
      const body = studioRunRequestSchema.parse(
        await request.json().catch(() => ({})),
      )
      return Response.json(await options.management.readiness(body))
    } catch (error) {
      return requestError(error)
    }
  }

  async function mobileTargets(): Promise<Response> {
    if (!options.management?.discoverMobileTargets) {
      return unavailable('Mobile target discovery is unavailable')
    }
    return Response.json(await options.management.discoverMobileTargets())
  }

  return async function handleProjectRequest(request, url) {
    const routes = new Map(
      Object.entries({
        'GET /api/project': async () =>
          Response.json(await options.loadProject()),
        'PUT /api/config': () => saveConfig(request),
        'PUT /api/credentials': () => saveCredential(request),
        'POST /api/credentials/test': testCredentials,
        'POST /api/run-readiness': () => runReadiness(request),
        'GET /api/mobile-targets': mobileTargets,
      }),
    )
    return routes.get(routeKey(request, url))?.() ?? null
  }
}
