import {
  requestError,
  routeKey,
  type StudioHttpHandler,
  unavailable,
} from '../../server/http'
import type { StudioVisualBaselineGateway } from './visual-baseline.contracts'
import { StudioVisualBaselineRefusedError } from './visual-baseline-refused-error'
import { visualBaselineAcceptRequestSchema } from './visual-baseline.schemas'

interface VisualBaselineRoutesOptions {
  visualBaselines?: StudioVisualBaselineGateway
}

async function acceptBaseline(
  gateway: StudioVisualBaselineGateway,
  request: Request,
): Promise<Response> {
  const parsed = visualBaselineAcceptRequestSchema.safeParse(
    await request.json().catch(() => ({})),
  )
  if (!parsed.success) return requestError(parsed.error)
  try {
    return Response.json(await gateway.accept(parsed.data))
  } catch (error) {
    return requestError(
      error,
      error instanceof StudioVisualBaselineRefusedError ? 409 : 500,
    )
  }
}

export function createVisualBaselineRoutes(
  options: VisualBaselineRoutesOptions,
): StudioHttpHandler {
  return async function handleVisualBaselineRequest(request, url) {
    if (routeKey(request, url) !== 'POST /api/visual-baselines/accept') {
      return null
    }
    if (!options.visualBaselines) {
      return unavailable('Visual baselines cannot be accepted in this Studio')
    }
    return acceptBaseline(options.visualBaselines, request)
  }
}
