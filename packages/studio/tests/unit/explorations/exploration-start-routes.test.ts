import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { createSpecificationWorkspace } from '../../../src/features/documents/documents'
import type {
  StudioExploration,
  StudioExplorationGateway,
} from '../../../src/features/explorations/exploration.contracts'
import { createExplorationRoutes } from '../../../src/features/explorations/exploration.routes'
import { createRunEventHub } from '../../../src/features/runs/run-event-hub'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

const validStart = {
  confirm: true,
  goal: 'Buy a notebook',
  profile: 'web',
  maxSteps: 4,
  timeoutMs: 60_000,
}

type Starter = NonNullable<StudioExplorationGateway['start']>
type StartBody = Record<string, string | number | boolean>

const noExplorations = new Map<string, StudioExploration>()
const noProposals = new Map<string, string>()

async function startRoutes(start?: Starter) {
  const root = await mkdtemp(join(tmpdir(), 'pickle-studio-explore-start-'))
  directories.push(root)
  const events = createRunEventHub()
  const calls: Parameters<Starter>[0][] = []
  const routes = createExplorationRoutes({
    documents: createSpecificationWorkspace({
      root,
      globs: 'features/**/*.feature',
    }),
    events,
    explorations: {
      read: async (runId) => noExplorations.get(runId),
      proposalRequest: async (runId) => noProposals.get(runId),
      start: start
        ? async (request, onEvent) => {
            calls.push(request)
            return start(request, onEvent)
          }
        : undefined,
    },
  })
  async function post(body: StartBody) {
    const request = new Request('http://127.0.0.1/api/explorations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return routes(request, new URL(request.url))
  }
  return { events, calls, post }
}

describe('POST /api/explorations', () => {
  test('is unavailable when the Studio cannot start explorations', async () => {
    const { post } = await startRoutes()
    expect((await post(validStart))?.status).toBe(501)
  })

  test('requires the explicit model-call confirmation and has no remote override', async () => {
    const { calls, post } = await startRoutes(async () => ({
      kind: 'started',
      id: 'run-x',
      done: Promise.resolve(),
    }))
    const { confirm: _confirm, ...unconfirmed } = validStart
    for (const body of [unconfirmed, { ...validStart, confirm: false }]) {
      const response = await post(body)
      expect(response?.status).toBe(400)
      expect(await response?.text()).toContain('calls the model')
    }
    expect((await post({ ...validStart, maxSteps: 0 }))?.status).toBe(400)
    expect((await post({ ...validStart, maxSteps: 101 }))?.status).toBe(400)
    expect((await post({ ...validStart, session: '../x' }))?.status).toBe(400)
    expect((await post({ ...validStart, allowRemote: true }))?.status).toBe(400)
    expect(calls).toEqual([])
  })

  test('starts, streams events under the run id, and finishes the live run', async () => {
    const finished = Promise.withResolvers<void>()
    const { events, calls, post } = await startRoutes(
      async (_request, onEvent) => {
        // Events can arrive before the route knows the run id.
        onEvent({
          type: 'diagnostic-recorded',
          profileId: 'web',
          diagnostic: {
            occurredAt: '2026-12-06T12:00:00.000Z',
            level: 'info',
            origin: 'runner',
            message: 'started',
          },
        })
        return { kind: 'started', id: 'run-explore-2', done: finished.promise }
      },
    )
    const response = await post(validStart)
    expect(response?.status).toBe(200)
    expect(await response?.json()).toEqual({ id: 'run-explore-2' })
    expect(calls).toEqual([validStart])
    expect(events.activeRunIds()).toEqual(['run-explore-2'])
    expect(events.bufferedEvents('run-explore-2')).toHaveLength(1)
    finished.resolve()
    await finished.promise
    await Bun.sleep(0)
    expect(events.activeRunIds()).toEqual([])
    expect(events.bufferedEvents('run-explore-2').at(-1)?.type).toBe(
      'run-finished',
    )
  })

  test('refuses a second start while a run is active, and maps gateway refusals', async () => {
    const { events, calls, post } = await startRoutes(async (request) =>
      request.goal === 'remote'
        ? {
            kind: 'refused',
            reason: 'remote',
            message: 'The base URL is not a local address.',
          }
        : {
            kind: 'refused',
            reason: 'busy',
            message: 'Another exploration is running for this project.',
          },
    )
    events.markActive('run-busy')
    const concurrent = await post(validStart)
    expect(concurrent?.status).toBe(409)
    expect(await concurrent?.text()).toContain('A Test run is in progress')
    expect(calls).toEqual([])
    events.finish('run-busy')

    const otherProcess = await post(validStart)
    expect(otherProcess?.status).toBe(409)
    expect(await otherProcess?.text()).toContain('Another exploration')

    const remote = await post({ ...validStart, goal: 'remote' })
    expect(remote?.status).toBe(403)
    expect(await remote?.text()).toContain('not a local address')
  })
})
