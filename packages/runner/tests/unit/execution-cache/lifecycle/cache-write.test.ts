import { describe, expect, test } from 'vitest'
import type {
  ExecutionCacheAdapter,
  ExecutionTargetAdapter,
  StepExecution,
} from '../../../../index'
import { runScenario } from '../../../../index'
import { finalScenarioAttempt } from '../../../../src/execution/run-scenario'
import {
  cacheRunInput,
  executionCache,
  localStore,
  memoryStore,
  readOnly,
  type Payload,
  prefixRepresentation,
  scenario,
} from './fixtures'

/** Describes each operation as `Run <operation>` so repairs show a diff. */
const describedCache: ExecutionCacheAdapter<Payload> = {
  ...executionCache,
  describeSteps(payload, steps) {
    return payload.operations.map((operation, index) => ({
      index,
      keyword: steps[index]?.keyword ?? '',
      text: steps[index]?.text ?? '',
      operations: [
        {
          index: 0,
          kind: 'click',
          summary: 'Click',
          target: {
            selector: { segments: [{ kind: 'literal', value: operation }] },
          },
        },
      ],
    }))
  },
}

interface Script {
  replay?: (stepIndex: number) => StepExecution | undefined
  adaptiveState?: StepExecution['state']
  compiled: string[]
}

function adapterFor(
  script: Script,
  cache: ExecutionCacheAdapter<Payload> = describedCache,
): ExecutionTargetAdapter {
  return {
    executionCache: cache,
    async openSession(input) {
      let inference = 0
      return {
        async executeStep(step, _signal, context) {
          const evaluation = context?.evaluation ?? input.mode
          if (evaluation === 'replay') {
            return (
              script.replay?.(context?.stepIndex ?? 0) ?? {
                state: 'passed' as const,
                resolvedActions: [],
              }
            )
          }
          inference++
          return {
            state:
              step.type === 'outcome'
                ? (script.adaptiveState ?? 'passed')
                : 'passed',
            resolvedActions: [],
            message:
              script.adaptiveState === 'failed' ? 'No receipt' : undefined,
          }
        },
        async complete() {
          return {
            inferenceCount: inference,
            replayRepresentation: prefixRepresentation(script.compiled),
          }
        },
        async close() {},
      }
    },
  }
}

const diverged: StepExecution = {
  state: 'failed',
  resolvedActions: [],
  replayDiverged: true,
  replayStopReason: 'target-not-found',
}

describe('Cache write outcome', () => {
  test('saved, then unchanged on a complete Replay hit', async () => {
    const script: Script = { compiled: ['confirm', 'assert-receipt'] }
    const { store, writes } = memoryStore()
    const input = cacheRunInput({ adapter: adapterFor(script), store })

    const miss = await runScenario(input)
    const hit = await runScenario(input)

    expect(finalScenarioAttempt(miss.result).cacheWrite).toBe('saved')
    expect(finalScenarioAttempt(hit.result)).toMatchObject({
      cacheOutcome: 'hit',
      cacheWrite: 'unchanged',
    })
    expect(writes).toHaveLength(1)
  })

  test('a failing cached assertion leaves the entry unchanged', async () => {
    const script: Script = { compiled: ['confirm', 'assert-receipt'] }
    const { store } = memoryStore()
    const input = cacheRunInput({ adapter: adapterFor(script), store })
    await runScenario(input)
    script.replay = (stepIndex) =>
      stepIndex === 1
        ? { state: 'failed', resolvedActions: [], message: 'No receipt' }
        : undefined

    const failed = await runScenario({ ...input, cachePolicy: 'cache-only' })

    expect(finalScenarioAttempt(failed.result)).toMatchObject({
      state: 'failed',
      cacheOutcome: 'hit',
      cacheWrite: 'unchanged',
    })
    expect(finalScenarioAttempt(failed.result).replayStop).toBeUndefined()
  })

  test('would-update when a read-only run produces a cacheable entry', async () => {
    const script: Script = { compiled: ['confirm', 'assert-receipt'] }
    const { store, writes } = memoryStore()

    const run = await runScenario(
      cacheRunInput({ adapter: adapterFor(script), store: readOnly(store) }),
    )

    expect(finalScenarioAttempt(run.result)).toMatchObject({
      state: 'passed',
      cacheOutcome: 'miss',
      cacheWrite: 'would-update',
    })
    expect(run.events.map((event) => event.type)).not.toContain('cache-written')
    expect(writes).toHaveLength(0)
  })

  test('a read-only run keeps an invalid entry and writes nothing', async () => {
    const script: Script = { compiled: ['confirm', 'assert-receipt'] }
    const { entries, store, writes } = memoryStore()
    const input = cacheRunInput({ adapter: adapterFor(script), store })
    await runScenario(input)
    const [entryKey] = [...entries.keys()]
    if (!entryKey) throw new Error('Expected a cache entry')
    entries.set(entryKey, '{"invalid":true}')

    const run = await runScenario({
      ...input,
      executionCache: { ...input.executionCache, store: readOnly(store) },
    })

    expect(finalScenarioAttempt(run.result)).toMatchObject({
      cacheWrite: 'would-update',
      replayStop: { reason: 'invalid-entry' },
    })
    expect(entries.get(entryKey)).toBe('{"invalid":true}')
    expect(writes).toHaveLength(1)
  })

  test('a passing repair is unconfirmed, keeps the entry, and shows a diff', async () => {
    const script: Script = { compiled: ['confirm', 'assert-receipt'] }
    const { entries, store, writes } = memoryStore()
    const input = cacheRunInput({ adapter: adapterFor(script), store })
    await runScenario(input)
    const before = [...entries.values()]
    script.replay = (stepIndex) => (stepIndex === 0 ? diverged : undefined)
    script.compiled = ['confirm-v2', 'assert-receipt']

    const repaired = await runScenario({
      ...input,
      executionCache: { ...input.executionCache, sourceRunId: 'run-2' },
    })

    expect(finalScenarioAttempt(repaired.result)).toMatchObject({
      state: 'passed',
      executionMode: 'adaptive',
      cacheWrite: 'unconfirmed',
      repair: {
        steps: [
          {
            index: 0,
            cached: ['Click confirm'],
            repaired: ['Click confirm-v2'],
          },
        ],
      },
    })
    expect(repaired.events.map((event) => event.type)).not.toContain(
      'cache-written',
    )
    expect(writes).toHaveLength(1)
    expect([...entries.values()]).toEqual(before)

    // The reviewed entry is still the cached path: the next run diverges again.
    const again = await runScenario({
      ...input,
      executionCache: { ...input.executionCache, sourceRunId: 'run-3' },
    })
    expect(finalScenarioAttempt(again.result).cacheWrite).toBe('unconfirmed')
  })

  test('a failing repair keeps the entry and never heals the regression', async () => {
    const script: Script = { compiled: ['confirm', 'assert-receipt'] }
    const { entries, store, writes } = memoryStore()
    const input = cacheRunInput({ adapter: adapterFor(script), store })
    await runScenario(input)
    const before = [...entries.values()]
    script.replay = (stepIndex) => (stepIndex === 0 ? diverged : undefined)
    script.adaptiveState = 'failed'
    script.compiled = ['confirm-v2']

    const failed = await runScenario({
      ...input,
      executionCache: { ...input.executionCache, sourceRunId: 'run-2' },
    })

    expect(finalScenarioAttempt(failed.result)).toMatchObject({
      state: 'failed',
      cacheWrite: 'kept',
      replayStop: { reason: 'target-not-found', handoff: 'resumed' },
      remainingOutcomeSteps: undefined,
    })
    expect(finalScenarioAttempt(failed.result).repair).toBeUndefined()
    expect(writes).toHaveLength(1)
    expect([...entries.values()]).toEqual(before)
  })

  test('a leased restart repair is not published and releases the lease', async () => {
    const cache = await localStore()
    let diverge = false
    const restartOnly: ExecutionCacheAdapter<Payload> = {
      ...describedCache,
      prefixPolicy: { mixedReplay: false, write: 'complete-scenario-only' },
    }
    const adapter: ExecutionTargetAdapter = {
      executionCache: restartOnly,
      async openSession(input) {
        return {
          async executeScenario() {
            if (input.mode === 'replay' && diverge) {
              return {
                replayDiverged: true,
                stepExecutions: [
                  {
                    state: 'failed' as const,
                    resolvedActions: [],
                    replayDiverged: true,
                  },
                ],
              }
            }
            return {
              stepExecutions: scenario.steps.map(() => ({
                state: 'passed' as const,
                resolvedActions: [],
              })),
            }
          },
          async complete() {
            return {
              inferenceCount: input.mode === 'replay' ? 0 : 1,
              replayRepresentation: prefixRepresentation(
                diverge
                  ? ['confirm-v2', 'assert-receipt']
                  : ['confirm', 'assert-receipt'],
              ),
            }
          },
          async close() {},
        }
      },
    }
    const input = cacheRunInput({
      adapter,
      store: cache,
      projectKey: cache.projectKey,
    })
    await runScenario(input)
    const [seeded] = await cache.inspect()
    diverge = true

    const restarted = await runScenario(input)
    const followUp = await runScenario(input)

    expect(finalScenarioAttempt(restarted.result)).toMatchObject({
      state: 'passed',
      cacheWrite: 'unconfirmed',
      repair: {
        steps: [
          {
            index: 0,
            cached: ['Click confirm'],
            repaired: ['Click confirm-v2'],
          },
        ],
      },
    })
    // The lease was released: a later run acquires it and evaluates again.
    expect(finalScenarioAttempt(followUp.result).cacheWrite).toBe('unconfirmed')
    const [after] = await cache.inspect()
    expect(after?.payloadDigest).toBe(seeded?.payloadDigest)
  })

  test('refresh replaces the entry on purpose and reports saved', async () => {
    const script: Script = { compiled: ['confirm', 'assert-receipt'] }
    const { store, writes } = memoryStore()
    const input = cacheRunInput({ adapter: adapterFor(script), store })
    await runScenario(input)
    script.compiled = ['confirm-v2', 'assert-receipt']

    const refreshed = await runScenario({ ...input, cachePolicy: 'refresh' })

    expect(finalScenarioAttempt(refreshed.result)).toMatchObject({
      cacheOutcome: 'refresh',
      cacheWrite: 'saved',
    })
    expect(writes).toHaveLength(2)
  })
})
