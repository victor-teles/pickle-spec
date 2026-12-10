import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  assertWatchCompatible,
  runWatchCommand,
} from '../../../src/run/run-watch'

test('rejects run options that cannot repeat on every save', () => {
  expect(() =>
    assertWatchCompatible({ selection: {}, watch: true, rerunId: 'run-1' }),
  ).toThrow(
    '--watch cannot be combined with --rerun or --failures: a rerun replays one persisted Test run.',
  )
  expect(() =>
    assertWatchCompatible({
      selection: {},
      watch: true,
      outputs: [{ format: 'junit', path: 'results.xml' }],
    }),
  ).toThrow(/export one with pickle export <id> --output <format=path>/)
  expect(() =>
    assertWatchCompatible({ selection: {}, watch: true, reporter: 'ndjson' }),
  ).toThrow('--watch cannot be combined with --reporter ndjson')
  expect(() =>
    assertWatchCompatible({
      selection: { tagExpression: '@smoke' },
      watch: true,
      cacheOnly: true,
      concurrency: 2,
    }),
  ).not.toThrow()
})

test('stopping cancels the active cycle through its signal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pickle-watch-stop-'))
  try {
    await writeFile(
      join(root, 'checkout.feature'),
      'Feature: Checkout\n  Scenario: Pay\n    Then it works\n',
    )
    const stop = new AbortController()
    const started = Promise.withResolvers<void>()
    const signals: AbortSignal[] = []
    const exitCode = runWatchCommand(
      { selection: {}, watch: true, pattern: '**/*.feature' },
      {
        root,
        debounceMs: 1,
        stopSignal: stop.signal,
        report: () => {},
        reportError: () => {},
        runCycle: async (input) => {
          if (input.signal) signals.push(input.signal)
          started.resolve()
          await new Promise((resolve) =>
            input.signal?.addEventListener('abort', resolve, { once: true }),
          )
          return { exitCode: 130, results: [] }
        },
      },
    )
    await started.promise
    stop.abort()
    expect(await exitCode).toBe(130)
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
