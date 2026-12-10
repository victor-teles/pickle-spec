import type { Scenario } from '@pickle-spec/spec'
import { describe, expect, test } from 'vitest'
import type {
  ExecutionCacheAdapter,
  ExecutionTargetAdapter,
  ReplayStopReason,
  RunEvent,
  StepExecution,
  StepExecutionContext,
} from '../../../../index'
import { formatJunit, runScenario } from '../../../../index'
import { finalScenarioAttempt } from '../../../../src/execution/run-scenario'
import {
  cacheRunInput,
  executionCache,
  memoryStore,
  type Payload,
  prefixRepresentation,
} from './fixtures'

const threeSteps: Scenario = {
  id: 'scnpayment0000000',
  name: 'Pay for an order',
  tags: [],
  steps: [
    { keyword: 'When', text: 'the order is confirmed', type: 'action' },
    { keyword: 'And', text: 'the card is charged', type: 'action' },
    { keyword: 'Then', text: 'the receipt is shown', type: 'outcome' },
  ],
}

const operations = ['confirm', 'charge', 'assert-receipt']

type ReplayScript = (stepIndex: number) => StepExecution | undefined

/** What a seeded run replays; set after the cache is seeded. */
interface ReplayControl {
  script?: ReplayScript
}

interface ScriptedAdapter {
  adapter: ExecutionTargetAdapter
  contexts: StepExecutionContext[]
  modes: string[]
}

/**
 * A step-session adapter whose Replay follows `replay` (undefined: pass) and
 * whose Adaptive evaluation passes and compiles every step.
 */
function scriptedAdapter(
  replay: ReplayControl,
  cache: ExecutionCacheAdapter<Payload> = executionCache,
): ScriptedAdapter {
  const contexts: StepExecutionContext[] = []
  const modes: string[] = []
  const adapter: ExecutionTargetAdapter = {
    executionCache: cache,
    async openSession(input) {
      modes.push(input.mode ?? 'adaptive')
      let adaptiveSteps = 0
      return {
        async executeStep(_step, _signal, context) {
          if (context) contexts.push(context)
          const stepIndex = context?.stepIndex ?? 0
          const evaluation = context?.evaluation ?? input.mode
          if (evaluation === 'replay') {
            return (
              replay.script?.(stepIndex) ?? {
                state: 'passed' as const,
                resolvedActions: [],
              }
            )
          }
          adaptiveSteps++
          return { state: 'passed' as const, resolvedActions: [] }
        },
        async complete() {
          return {
            inferenceCount: adaptiveSteps,
            replayRepresentation: prefixRepresentation(operations),
          }
        },
        async close() {},
      }
    },
  }
  return { adapter, contexts, modes }
}

function divergedAt(
  divergedIndex: number,
  reason?: ReplayStopReason,
  replayHandoff?: StepExecution['replayHandoff'],
): ReplayScript {
  return (stepIndex) =>
    stepIndex === divergedIndex
      ? {
          state: 'failed',
          resolvedActions: [],
          replayDiverged: true,
          replayStopReason: reason,
          replayHandoff,
          message: 'Replay diverged',
        }
      : undefined
}

function divergenceEvents(events: readonly RunEvent[]) {
  return events.flatMap((event) =>
    event.type === 'replay-diverged'
      ? [
          {
            reason: event.reason,
            stepIndex: event.scope.stepIndex,
            attempt: event.scope.attempt,
          },
        ]
      : [],
  )
}

async function seededRun(
  replay: ReplayControl,
  cache?: ExecutionCacheAdapter<Payload>,
) {
  const scripted = scriptedAdapter(replay, cache)
  const store = memoryStore()
  const input = cacheRunInput({
    adapter: scripted.adapter,
    store: store.store,
    selectedScenario: threeSteps,
  })
  const seed = await runScenario(input)
  return { ...scripted, ...store, input, seed }
}

describe('Replay stop reasons', () => {
  test.each<ReplayStopReason>([
    'target-not-found',
    'ambiguous-target',
    'action-failed',
    'end-state-mismatch',
    'viewport-changed',
  ])(
    'records %s where Replay stopped and resumes that step on the current page',
    async (reason) => {
      const replay: ReplayControl = {}
      const run = await seededRun(replay)
      replay.script = divergedAt(1, reason)

      const healed = await runScenario({
        ...run.input,
        executionCache: { ...run.input.executionCache, sourceRunId: 'run-2' },
      })

      const attempt = finalScenarioAttempt(healed.result)
      expect(attempt).toMatchObject({
        state: 'passed',
        executionMode: 'adaptive',
        cacheOutcome: 'partial-hit',
        prefixStepCount: 1,
        replayStop: { reason, stepIndex: 1, handoff: 'resumed' },
      })
      expect(attempt.inferenceCount).toBeGreaterThan(0)
      expect(divergenceEvents(healed.events)).toEqual([
        { reason, stepIndex: 1, attempt: 1 },
      ])
      // One session: the same page continues, it does not restart.
      expect(run.modes).toEqual(['adaptive', 'replay'])
      const handedOff = run.contexts.filter((context) => context.handoff)
      expect(handedOff).toEqual([
        expect.objectContaining({
          stepIndex: 1,
          evaluation: 'adaptive',
          handoff: { reason, replayedSteps: ['When the order is confirmed'] },
        }),
      ])
    },
  )

  test('defaults an unnamed divergence to action-failed', async () => {
    const replay: ReplayControl = {}
    const run = await seededRun(replay)
    replay.script = divergedAt(0)

    const healed = await runScenario({
      ...run.input,
      executionCache: { ...run.input.executionCache, sourceRunId: 'run-2' },
    })

    expect(finalScenarioAttempt(healed.result).replayStop).toEqual({
      reason: 'action-failed',
      stepIndex: 0,
      handoff: 'resumed',
    })
    expect(run.contexts.find((context) => context.handoff)?.handoff).toEqual({
      reason: 'action-failed',
      replayedSteps: [],
    })
  })

  test('cache-only records the reason without a hand-off', async () => {
    const replay: ReplayControl = {}
    const run = await seededRun(replay)
    replay.script = divergedAt(1, 'target-not-found')

    const strict = await runScenario({
      ...run.input,
      cachePolicy: 'cache-only',
      executionCache: { ...run.input.executionCache, sourceRunId: 'run-2' },
    })

    expect(finalScenarioAttempt(strict.result)).toMatchObject({
      state: 'failed',
      executionMode: 'replay',
      cacheOutcome: 'hit',
      inferenceCount: 0,
      failureKind: 'cache-miss',
      cacheWrite: 'kept',
      replayStop: {
        reason: 'target-not-found',
        stepIndex: 1,
        handoff: 'none',
      },
    })
    expect(divergenceEvents(strict.events)).toEqual([
      { reason: 'target-not-found', stepIndex: 1, attempt: 1 },
    ])
    expect(run.contexts.some((context) => context.handoff)).toBe(false)
  })

  test('missing-entry is recorded on a miss and on a cache-only miss', async () => {
    const scripted = scriptedAdapter({})
    const { store } = memoryStore()
    const input = cacheRunInput({
      adapter: scripted.adapter,
      store,
      selectedScenario: threeSteps,
    })

    const strict = await runScenario({ ...input, cachePolicy: 'cache-only' })
    const miss = await runScenario(input)

    expect(finalScenarioAttempt(strict.result)).toMatchObject({
      failureKind: 'cache-miss',
      cacheWrite: 'not-written',
      replayStop: { reason: 'missing-entry', handoff: 'none' },
    })
    expect(finalScenarioAttempt(miss.result)).toMatchObject({
      state: 'passed',
      cacheOutcome: 'miss',
      cacheWrite: 'saved',
      replayStop: { reason: 'missing-entry' },
    })
    expect(finalScenarioAttempt(miss.result).replayStop?.stepIndex).toBe(
      undefined,
    )
  })

  test('invalid-entry deletes the entry and reports it evicted', async () => {
    const failing: ExecutionTargetAdapter = {
      executionCache,
      async openSession() {
        return {
          async executeStep() {
            return {
              state: 'failed' as const,
              resolvedActions: [],
              message: 'Order service is down',
            }
          },
          async complete() {
            return {
              inferenceCount: 1,
              replayRepresentation: prefixRepresentation([]),
            }
          },
          async close() {},
        }
      },
    }
    const { entries, store } = memoryStore()
    const input = cacheRunInput({
      adapter: failing,
      store,
      selectedScenario: threeSteps,
    })
    const corrupt = async () => {
      // A second run writes an entry the adapter cannot parse.
      const scripted = scriptedAdapter({})
      await runScenario({ ...input, adapter: scripted.adapter })
      for (const key of entries.keys()) entries.set(key, '{"not":"an entry"}')
    }

    await corrupt()
    const strict = await runScenario({ ...input, cachePolicy: 'cache-only' })
    await corrupt()
    const adaptive = await runScenario(input)

    expect(finalScenarioAttempt(strict.result)).toMatchObject({
      cacheWrite: 'evicted',
      replayStop: { reason: 'invalid-entry', handoff: 'none' },
    })
    expect(finalScenarioAttempt(adaptive.result)).toMatchObject({
      state: 'failed',
      cacheWrite: 'evicted',
      replayStop: { reason: 'invalid-entry' },
    })
    expect(entries.size).toBe(0)
  })

  test('gap is a planned hand-off where a shorter prefix ends', async () => {
    const { store } = memoryStore()
    const compiledHead: ExecutionTargetAdapter = {
      executionCache,
      async openSession() {
        return {
          async executeStep() {
            return { state: 'passed' as const, resolvedActions: [] }
          },
          async complete() {
            return {
              inferenceCount: 1,
              replayRepresentation: prefixRepresentation(['confirm']),
            }
          },
          async close() {},
        }
      },
    }
    const input = cacheRunInput({
      adapter: compiledHead,
      store,
      selectedScenario: threeSteps,
    })
    await runScenario(input)

    const strict = await runScenario({ ...input, cachePolicy: 'cache-only' })
    const mixed = await runScenario(input)

    expect(finalScenarioAttempt(strict.result).replayStop).toEqual({
      reason: 'gap',
      stepIndex: 1,
      handoff: 'none',
    })
    expect(finalScenarioAttempt(mixed.result)).toMatchObject({
      cacheOutcome: 'partial-hit',
      replayStop: { reason: 'gap', stepIndex: 1, handoff: 'resumed' },
    })
    expect(mixed.events.map((event) => event.type)).not.toContain(
      'replay-diverged',
    )
  })

  test('retry marks Adaptive attempts that restarted after Replay stopped', async () => {
    const { store } = memoryStore()
    let diverge = false
    const restartOnly: ExecutionCacheAdapter<Payload> = {
      ...executionCache,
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
                  { state: 'passed' as const, resolvedActions: [] },
                  {
                    state: 'failed' as const,
                    resolvedActions: [],
                    replayDiverged: true,
                    replayStopReason: 'target-not-found' as const,
                  },
                ],
              }
            }
            return {
              stepExecutions: threeSteps.steps.map(() => ({
                state: 'passed' as const,
                resolvedActions: [],
              })),
            }
          },
          async complete() {
            return {
              inferenceCount: input.mode === 'replay' ? 0 : 2,
              replayRepresentation: prefixRepresentation(operations),
            }
          },
          async close() {},
        }
      },
    }
    const input = cacheRunInput({
      adapter,
      store,
      selectedScenario: threeSteps,
    })
    await runScenario(input)
    diverge = true

    const restarted = await runScenario(input)

    expect(restarted.result.attempts).toMatchObject([
      {
        attempt: 1,
        executionMode: 'replay',
        replayStop: {
          reason: 'target-not-found',
          stepIndex: 1,
          handoff: 'restarted',
        },
      },
      {
        attempt: 2,
        state: 'passed',
        executionMode: 'adaptive',
        replayStop: { reason: 'retry' },
        cacheWrite: 'unconfirmed',
      },
    ])
    expect(divergenceEvents(restarted.events)).toEqual([
      { reason: 'target-not-found', stepIndex: 1, attempt: 1 },
    ])
    // The scenario-finished event of the Replay attempt carries the restart.
    const replayFinished = restarted.events.find(
      (event) =>
        event.type === 'scenario-finished' && event.scope.attempt === 1,
    )
    expect(
      replayFinished?.type === 'scenario-finished'
        ? replayFinished.attempt.replayStop?.handoff
        : undefined,
    ).toBe('restarted')
  })

  test('a step session can ask to restart instead of resuming', async () => {
    const replay: ReplayControl = {}
    const run = await seededRun(replay)
    replay.script = divergedAt(1, 'end-state-mismatch', 'restart')

    const restarted = await runScenario({
      ...run.input,
      executionCache: { ...run.input.executionCache, sourceRunId: 'run-2' },
    })

    expect(run.modes).toEqual(['adaptive', 'replay', 'adaptive'])
    expect(restarted.result.attempts).toMatchObject([
      {
        attempt: 1,
        replayStop: {
          reason: 'end-state-mismatch',
          stepIndex: 1,
          handoff: 'restarted',
        },
      },
      { attempt: 2, state: 'passed', replayStop: { reason: 'retry' } },
    ])
    expect(
      restarted.events
        .filter((event) => event.type === 'adaptive-fallback-started')
        .map((event) => event.scope.attempt),
    ).toEqual([2])
    expect(run.contexts.some((context) => context.handoff)).toBe(false)
  })

  test('records the outcome steps a failed attempt did not reach', async () => {
    const { store } = memoryStore()
    const adapter: ExecutionTargetAdapter = {
      async openSession() {
        return {
          async executeStep(_step, _signal, context) {
            return context?.stepIndex === 0
              ? {
                  state: 'failed' as const,
                  resolvedActions: [],
                  message: 'Confirm button is disabled',
                }
              : { state: 'passed' as const, resolvedActions: [] }
          },
          async close() {},
        }
      },
    }
    const failed = await runScenario({
      ...cacheRunInput({ adapter, store, selectedScenario: threeSteps }),
      executionCache: undefined,
    })
    const passed = await runScenario({
      ...cacheRunInput({
        adapter: scriptedAdapter({}).adapter,
        store,
        selectedScenario: threeSteps,
      }),
    })

    expect(finalScenarioAttempt(failed.result).remainingOutcomeSteps).toEqual([
      { index: 2, keyword: 'Then', text: 'the receipt is shown' },
    ])
    expect(
      finalScenarioAttempt(passed.result).remainingOutcomeSteps,
    ).toBeUndefined()
  })

  test('JUnit carries the stop reason and the cache write', async () => {
    const replay: ReplayControl = {}
    const run = await seededRun(replay)
    replay.script = divergedAt(1, 'target-not-found')
    const healed = await runScenario({
      ...run.input,
      executionCache: { ...run.input.executionCache, sourceRunId: 'run-2' },
    })

    const junit = formatJunit({
      schemaVersion: 2,
      id: 'run-2',
      startedAt: '2026-01-01T00:00:00.000Z',
      state: healed.result.state,
      results: [healed.result],
    })

    expect(junit).toContain(
      'name="replay-stop-reason" value="target-not-found"',
    )
    expect(junit).toContain('name="cache-write" value="unconfirmed"')
  })
})
