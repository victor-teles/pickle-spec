import { expect, test } from 'vitest'
import {
  createWatchScheduler,
  type WatchBatch,
} from '../../../src/run/watch/watch-scheduler'

const debounceMs = 20

function recordingScheduler() {
  const batches: WatchBatch[] = []
  const releases: (() => void)[] = []
  let concurrent = 0
  let maxConcurrent = 0
  const scheduler = createWatchScheduler({
    debounceMs,
    async run(batch) {
      batches.push(batch)
      concurrent += 1
      maxConcurrent = Math.max(maxConcurrent, concurrent)
      const release = Promise.withResolvers<void>()
      releases.push(release.resolve)
      await release.promise
      concurrent -= 1
    },
    onError(cause) {
      throw cause
    },
  })
  return {
    scheduler,
    batches,
    maxConcurrent: () => maxConcurrent,
    releaseNext: () => releases.shift()?.(),
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting')
    await Bun.sleep(2)
  }
}

test('runs the initial cycle immediately and debounces a burst into one batch', async () => {
  const { scheduler, batches, releaseNext } = recordingScheduler()

  scheduler.notify({ kind: 'initial' })
  expect(batches).toEqual([{ initial: true, configuration: false, uris: [] }])
  releaseNext()
  await waitFor(() => !scheduler.active())

  scheduler.notify({ kind: 'specification', uri: 'features/b.feature' })
  scheduler.notify({ kind: 'specification', uri: 'features/a.feature' })
  scheduler.notify({ kind: 'specification', uri: 'features/b.feature' })
  expect(batches).toHaveLength(1)
  await waitFor(() => batches.length === 2)
  expect(batches[1]).toEqual({
    initial: false,
    configuration: false,
    uris: ['features/a.feature', 'features/b.feature'],
  })
  releaseNext()
  await scheduler.stop()
})

test('queues one merged rerun while a cycle is active and never overlaps', async () => {
  const { scheduler, batches, maxConcurrent, releaseNext } =
    recordingScheduler()

  scheduler.notify({ kind: 'initial' })
  scheduler.notify({ kind: 'specification', uri: 'features/a.feature' })
  await Bun.sleep(debounceMs * 3)
  scheduler.notify({ kind: 'configuration' })
  await Bun.sleep(debounceMs * 3)
  expect(batches).toHaveLength(1)

  releaseNext()
  await waitFor(() => batches.length === 2)
  expect(batches[1]).toEqual({
    initial: false,
    configuration: true,
    uris: ['features/a.feature'],
  })
  releaseNext()
  await waitFor(() => !scheduler.active())
  await Bun.sleep(debounceMs * 3)
  expect(batches).toHaveLength(2)
  expect(maxConcurrent()).toBe(1)
})

test('stop drops queued changes and waits for the active cycle', async () => {
  const { scheduler, batches, releaseNext } = recordingScheduler()

  scheduler.notify({ kind: 'initial' })
  scheduler.notify({ kind: 'specification', uri: 'features/a.feature' })
  let stopped = false
  const stopping = scheduler.stop().then(() => {
    stopped = true
  })
  await Bun.sleep(debounceMs * 3)
  expect(stopped).toBe(false)

  releaseNext()
  await stopping
  scheduler.notify({ kind: 'specification', uri: 'features/b.feature' })
  await Bun.sleep(debounceMs * 3)
  expect(batches).toHaveLength(1)
})
