import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { failureTraces, renderFailureTrace } from '../../../../index'
import type { TestResult } from '../../../../src/execution/run-scenario'
import { requiredValue } from '../../../../src/required-value'
import {
  openTestRunStore,
  passedResult,
  resultWithArtifact,
  scenarioFinished,
  storageFor,
  tempRoot,
} from './fixtures'

function failedReplay(screenshotPath: string): TestResult {
  const base = resultWithArtifact('Pay for the order', 'failed', screenshotPath)
  const attempt = requiredValue(base.attempts[0])
  const step = requiredValue(attempt.steps[0])
  const logLines = Array.from({ length: 25 }, (_, index) => ({
    occurredAt: `2026-08-15T12:00:00.${String(index).padStart(3, '0')}Z`,
    level: 'info' as const,
    origin: 'application' as const,
    stream: 'stdout' as const,
    message: `app line ${index + 1}`,
  }))
  return {
    ...base,
    attempts: [
      {
        ...attempt,
        executionMode: 'replay',
        cacheOutcome: 'fallback',
        inferenceCount: 2,
        replayStop: {
          reason: 'target-not-found',
          stepIndex: 0,
          handoff: 'resumed',
        },
        cacheWrite: 'unconfirmed',
        evidenceAvailability: attempt.evidenceAvailability.map((item) =>
          item.kind === 'diagnostics'
            ? { kind: item.kind, state: 'available' as const }
            : item,
        ),
        message: 'Expected "Paid" but the page shows ``Error``',
        diagnostics: [
          ...logLines,
          {
            occurredAt: '2026-08-15T12:00:00.000Z',
            level: 'error',
            origin: 'console',
            message: 'console noise is not application output',
          },
        ],
        remainingOutcomeSteps: [
          { index: 1, keyword: 'And', text: 'the receipt is shown' },
        ],
        steps: [{ ...step, message: 'No element matches "Pay"' }],
      },
    ],
  }
}

test('a failure trace names the replay stop, hand-off, cache write, error, screenshot, and log tail', () => {
  const markdown = renderFailureTrace(
    failedReplay('/runs/run-1/artifacts/pay.png'),
    'run-1',
  )

  expect(markdown).toContain('# Failure trace: Pay for the order')
  expect(markdown).toContain('- Result: `failed`, attempt 1 of 1')
  expect(markdown).toContain('- Test run: `run-1`')
  expect(markdown).toContain(
    '- Execution: mode `replay`, Cache outcome `fallback`, 2 model inferences',
  )
  expect(markdown).toContain(
    '- Replay stopped at step 1: `target-not-found`; hand-off `resumed`',
  )
  expect(markdown).toContain('- Cache write: `unconfirmed`')
  // The fence is longer than the backtick run inside the message.
  expect(markdown).toContain(
    '```text\nExpected "Paid" but the page shows ``Error``\n```',
  )
  expect(markdown).toContain('1. [failed] Then the purchase succeeds')
  expect(markdown).toContain('   No element matches "Pay"')
  expect(markdown).toContain('2. [not run] And the receipt is shown')
  expect(markdown).toContain('- Step 1: `/runs/run-1/artifacts/pay.png`')
  expect(markdown).toContain('[stdout] app line 25')
  expect(markdown).toContain('[stdout] app line 6')
  expect(markdown).not.toContain('app line 5\n')
  expect(markdown).not.toContain('console noise')
})

test('only failed and infrastructure-error results get a trace, with unique keys', () => {
  const failed = failedReplay('/a.png')
  const infrastructure = {
    ...passedResult('Pay for the order'),
    state: 'infrastructure-error' as const,
    executionTargetProfile: { id: 'mobile/android' },
  }
  const traces = failureTraces({
    id: 'run-2',
    results: [passedResult('Browse'), failed, infrastructure, failed],
  })

  expect(traces.map((trace) => trace.relativePath)).toEqual([
    join('results', 'scenario-pay-for-the-order--deterministic', 'trace.md'),
    join('results', 'scenario-pay-for-the-order--mobile-android', 'trace.md'),
    join('results', 'scenario-pay-for-the-order--deterministic-2', 'trace.md'),
  ])
  expect(
    requiredValue(traces[1]).markdown.includes('No screenshot was retained.'),
  ).toBe(true)
})

test('the store writes trace.md for failed results when the run finishes', async () => {
  const root = await tempRoot()
  const screenshot = join(root, 'pay.png')
  await Bun.write(screenshot, 'png')
  const store = openTestRunStore({ root, createId: () => 'run-traces' })
  const run = await store.create()
  await run.append(scenarioFinished(passedResult('Browse')))
  await run.append(scenarioFinished(failedReplay(screenshot)))
  const runDirectory = join(storageFor(root).runsDirectory, run.id)

  await run.materialize({ finished: false })
  expect(await Bun.file(join(runDirectory, 'results')).exists()).toBe(false)

  const manifest = await run.materialize()
  const [trace] = failureTraces(manifest)
  const tracePath = join(runDirectory, requiredValue(trace).relativePath)

  expect(await readdir(join(runDirectory, 'results'))).toEqual([
    'scenario-pay-for-the-order--deterministic',
  ])
  const written = await Bun.file(tracePath).text()
  expect(written).toBe(requiredValue(trace).markdown)
  // The screenshot path points at the copy inside the run, not the source.
  expect(written).toContain(join(runDirectory, 'artifacts'))
  expect(written).not.toContain(`\`${screenshot}\``)
})
