import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { StudioAuthoringSetupError } from '../../../src/features/documents/authoring-setup-error'
import { createSpecificationWorkspace } from '../../../src/features/documents/documents'
import type {
  StudioExploration,
  StudioExplorationGateway,
} from '../../../src/features/explorations/exploration.contracts'
import { createExplorationRoutes } from '../../../src/features/explorations/exploration.routes'
import { studioExplorationSchema } from '../../../src/features/explorations/exploration.schemas'
import type { StudioAuthoringGateway } from '../../../src/features/project/project.contracts'
import { studioRunRequestSchema } from '../../../src/features/runs/run.schemas'

const exploration: StudioExploration = {
  runId: 'run-explore',
  profileId: 'web',
  record: {
    version: 1,
    goal: 'Buy a notebook',
    baseUrl: 'http://127.0.0.1:4000',
    stopReason: 'agent-done',
    maxSteps: 20,
    timeoutMs: 300_000,
    findings: [
      {
        id: 'f1',
        title: 'Cart count is wrong after adding twice',
        severity: 'high',
        expected: 'The cart shows 2 items',
        actual: 'The cart shows 1 item',
        stepsToReproduce: ['Open the shop', 'Add the notebook twice'],
        stepIndex: 2,
      },
    ],
  },
  confirmations: [],
}

const proposedSource = `Feature: Cart
  Scenario: Adding twice counts two items
    Given I open the shop
    When I add the notebook twice
    Then the cart shows 2 items
`

function gateway(): StudioExplorationGateway & { prompts: string[] } {
  const prompts: string[] = []
  return {
    prompts,
    async read(runId) {
      return runId === exploration.runId ? exploration : undefined
    },
    async proposalRequest(runId, findingId) {
      const known = runId === exploration.runId && findingId === 'f1'
      const prompt = known
        ? `Reproduce: ${exploration.record.findings[0]?.title}`
        : undefined
      if (prompt) prompts.push(prompt)
      return prompt
    },
  }
}

function authoring(
  propose: StudioAuthoringGateway['propose'] = async () => ({
    source: proposedSource,
  }),
): StudioAuthoringGateway & { requests: string[] } {
  const requests: string[] = []
  return {
    requests,
    model: { provider: 'anthropic', name: 'test-model' },
    async propose(request) {
      requests.push(request.prompt)
      return propose(request)
    },
  }
}

function proposeRequest(
  runId: string,
  findingId: string,
  body: { uri?: string },
): Request {
  return new Request(
    `http://127.0.0.1/api/explorations/${runId}/findings/${findingId}/propose`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  )
}

describe('exploration routes', () => {
  const directories: string[] = []

  afterEach(async () => {
    await Promise.all(
      directories
        .splice(0)
        .map((directory) => rm(directory, { recursive: true, force: true })),
    )
  })

  async function workspace() {
    const root = await mkdtemp(join(tmpdir(), 'pickle-studio-explore-'))
    directories.push(root)
    await mkdir(join(root, 'features'), { recursive: true })
    return {
      root,
      documents: createSpecificationWorkspace({
        root,
        globs: 'features/**/*.feature',
      }),
    }
  }

  test('is unavailable without a gateway and ignores other routes', async () => {
    const { documents } = await workspace()
    const routes = createExplorationRoutes({ documents })
    const url = new URL('http://127.0.0.1/api/explorations/run-explore')
    expect((await routes(new Request(url), url))?.status).toBe(501)
    const other = new URL('http://127.0.0.1/api/runs')
    expect(await routes(new Request(other), other)).toBeNull()
  })

  test('reads an exploration and returns 404 for other runs', async () => {
    const { documents } = await workspace()
    const routes = createExplorationRoutes({
      documents,
      explorations: gateway(),
    })
    const url = new URL('http://127.0.0.1/api/explorations/run-explore')
    const response = await routes(new Request(url), url)
    expect(response?.status).toBe(200)
    expect(studioExplorationSchema.parse(await response?.json())).toEqual(
      exploration,
    )
    const missing = new URL('http://127.0.0.1/api/explorations/run-suite')
    expect((await routes(new Request(missing), missing))?.status).toBe(404)
  })

  test('proposes a Specification for a finding without writing it', async () => {
    const { root, documents } = await workspace()
    const explorations = gateway()
    const author = authoring()
    const routes = createExplorationRoutes({
      documents,
      explorations,
      authoring: author,
    })
    const request = proposeRequest('run-explore', 'f1', {
      uri: 'features/cart.feature',
    })
    const response = await routes(request, new URL(request.url))
    expect(response?.status).toBe(200)
    const preview = await response?.json()
    expect(preview.source).toContain('Feature: Cart')
    expect(preview.source).toContain('@pickle:state:draft')
    expect(preview.diff).toContain('+Feature: Cart')
    expect(author.requests).toEqual(explorations.prompts)
    expect(author.requests[0]).toContain('Cart count is wrong')
    expect(await readdir(join(root, 'features'))).toEqual([])
  })

  test('rejects unknown findings, missing paths, and missing AI setup', async () => {
    const { root, documents } = await workspace()
    const author = authoring()
    const routes = createExplorationRoutes({
      documents,
      explorations: gateway(),
      authoring: author,
    })
    const unknown = proposeRequest('run-explore', 'f9', {
      uri: 'features/x.feature',
    })
    expect((await routes(unknown, new URL(unknown.url)))?.status).toBe(404)
    const noPath = proposeRequest('run-explore', 'f1', {})
    expect((await routes(noPath, new URL(noPath.url)))?.status).toBe(400)
    expect(author.requests).toEqual([])

    const withoutAuthoring = createExplorationRoutes({
      documents,
      explorations: gateway(),
    })
    const unavailable = proposeRequest('run-explore', 'f1', {
      uri: 'features/x.feature',
    })
    expect(
      (await withoutAuthoring(unavailable, new URL(unavailable.url)))?.status,
    ).toBe(501)

    const setup = createExplorationRoutes({
      documents,
      explorations: gateway(),
      authoring: authoring(async () => {
        throw new StudioAuthoringSetupError('Add a model key')
      }),
    })
    const setupRequest = proposeRequest('run-explore', 'f1', {
      uri: 'features/x.feature',
    })
    const response = await setup(setupRequest, new URL(setupRequest.url))
    expect(response?.status).toBe(412)
    expect(await response?.json()).toEqual({
      code: 'authoring-setup-required',
      message: 'Add a model key',
    })
    expect(await readdir(join(root, 'features'))).toEqual([])
  })
})

describe('finding confirmation run requests', () => {
  test('accept a confirmation alone and refuse it mixed with a selection', () => {
    const confirmFinding = {
      runId: 'run-explore',
      findingId: 'f1',
      uri: 'features/cart.feature',
      source: proposedSource,
    }
    expect(studioRunRequestSchema.parse({ confirmFinding })).toEqual({
      confirmFinding,
    })
    expect(
      studioRunRequestSchema.safeParse({ confirmFinding, suite: 'smoke' })
        .success,
    ).toBe(false)
    expect(
      studioRunRequestSchema.safeParse({
        confirmFinding: { ...confirmFinding, source: '' },
      }).success,
    ).toBe(false)
    expect(studioRunRequestSchema.parse({ suite: 'smoke' })).toEqual({
      suite: 'smoke',
    })
  })
})
