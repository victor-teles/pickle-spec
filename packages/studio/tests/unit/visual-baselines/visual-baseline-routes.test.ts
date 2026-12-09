import { describe, expect, test } from 'vitest'
import type {
  StudioVisualBaselineAcceptRequest,
  StudioVisualBaselineGateway,
} from '../../../src/features/visual-baselines/visual-baseline.contracts'
import { StudioVisualBaselineRefusedError } from '../../../src/features/visual-baselines/visual-baseline-refused-error'
import { createVisualBaselineRoutes } from '../../../src/features/visual-baselines/visual-baseline.routes'

const url = new URL('http://127.0.0.1/api/visual-baselines/accept')
const body: StudioVisualBaselineAcceptRequest = {
  runId: 'run-1',
  specificationUri: 'features/checkout.feature',
  scenarioId: 'scenario-checkout',
  profileId: 'web',
  attempt: 1,
  stepIndex: 1,
  confirmed: true,
}

type RequestBody = Omit<StudioVisualBaselineAcceptRequest, 'confirmed'> & {
  confirmed?: boolean
  baseline?: string
}

function post(value: RequestBody): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
  })
}

function recordingGateway(
  accept: StudioVisualBaselineGateway['accept'] = async () => ({
    baseline: 'features/checkout.feature-snapshots/checkout-web.png',
    bytes: 120,
  }),
) {
  const requests: StudioVisualBaselineAcceptRequest[] = []
  const gateway: StudioVisualBaselineGateway = {
    async accept(request) {
      requests.push(request)
      return accept(request)
    },
  }
  return { gateway, requests }
}

describe('POST /api/visual-baselines/accept', () => {
  test('is unavailable without a gateway and ignores other routes', async () => {
    const routes = createVisualBaselineRoutes({})
    const response = await routes(post(body), url)
    expect(response?.status).toBe(501)
    expect(await routes(new Request(url), url)).toBeNull()
  })

  test('requires an explicit confirmation and never accepts a path', async () => {
    const { gateway, requests } = recordingGateway()
    const routes = createVisualBaselineRoutes({ visualBaselines: gateway })

    const unconfirmed = await routes(post({ ...body, confirmed: false }), url)
    expect(unconfirmed?.status).toBe(400)
    expect(await unconfirmed?.text()).toContain(
      'Review the screenshot and confirm before accepting a baseline',
    )
    const missing = await routes(post({ ...body, confirmed: undefined }), url)
    expect(missing?.status).toBe(400)
    const withPath = await routes(
      post({ ...body, baseline: '../outside.png' }),
      url,
    )
    expect(withPath?.status).toBe(400)
    expect(requests).toEqual([])
  })

  test('returns the written baseline after a confirmed request', async () => {
    const { gateway, requests } = recordingGateway()
    const routes = createVisualBaselineRoutes({ visualBaselines: gateway })

    const response = await routes(post(body), url)
    expect(response?.status).toBe(200)
    expect(await response?.json()).toEqual({
      baseline: 'features/checkout.feature-snapshots/checkout-web.png',
      bytes: 120,
    })
    expect(requests).toEqual([body])
  })

  test('reports a refusal as a conflict with its reason', async () => {
    const { gateway } = recordingGateway(async () => {
      throw new StudioVisualBaselineRefusedError(
        'The "checkout" screenshot has outcome "matched"; there is no new screenshot to accept',
      )
    })
    const routes = createVisualBaselineRoutes({ visualBaselines: gateway })

    const response = await routes(post(body), url)
    expect(response?.status).toBe(409)
    expect(await response?.text()).toBe(
      'The "checkout" screenshot has outcome "matched"; there is no new screenshot to accept',
    )
  })
})
