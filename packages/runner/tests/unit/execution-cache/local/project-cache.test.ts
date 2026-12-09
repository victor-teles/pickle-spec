import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  executionCacheProjectKey,
  localProjectKey,
  openProjectExecutionCache,
} from '../../../../index'
import { serialized, tempRoot, writeMetadata } from './fixtures'

const projectId = 'checkout-app-7f3a'

async function openShared(projectRoot: string, cacheRoot: string) {
  return openProjectExecutionCache({
    projectRoot,
    projectId,
    sharedDirectory: join(projectRoot, '.pickle', 'cache'),
    cacheRoot,
  })
}

async function directoryTexts(directory: string): Promise<string[]> {
  const names = (await readdir(directory)).toSorted()
  return Promise.all(
    names.map((name) => readFile(join(directory, name), 'utf8')),
  )
}

describe('project Execution cache', () => {
  test('keys on the project id, else on this checkout', async () => {
    const first = await tempRoot('pickle-project-a')
    const second = await tempRoot('pickle-project-b')

    expect(executionCacheProjectKey(first, projectId)).toBe(
      executionCacheProjectKey(second, projectId),
    )
    expect(executionCacheProjectKey(first, 'another-app')).not.toBe(
      executionCacheProjectKey(first, projectId),
    )
    expect(executionCacheProjectKey(first)).toBe(localProjectKey(first))
    expect(executionCacheProjectKey(first)).not.toBe(
      executionCacheProjectKey(second),
    )
  })

  test('writes one readable file per Scenario and profile, then replays it in another checkout', async () => {
    const checkoutA = await tempRoot('pickle-checkout-a')
    const checkoutB = await tempRoot('pickle-checkout-b')
    const cacheA = await openShared(checkoutA, await tempRoot('pickle-home-a'))
    const older = serialized(cacheA.projectKey, 'scenario-v1')
    const newer = serialized(cacheA.projectKey, 'scenario-v2')

    await cacheA.write(older, writeMetadata)
    await cacheA.write(newer, writeMetadata)

    const sharedA = join(checkoutA, '.pickle', 'cache')
    const [file, ...others] = await directoryTexts(sharedA)
    expect(others).toEqual([])
    expect(JSON.parse(file ?? '')).toMatchObject({
      kind: 'pickle-execution-cache-entry',
      sourceRunId: 'run-1',
      evaluationInferenceCount: 2,
      entry: { schemaVersion: 2, key: newer.key },
    })

    const [fileName] = await readdir(sharedA)
    await Bun.write(
      join(checkoutB, '.pickle', 'cache', fileName ?? ''),
      file ?? '',
    )
    const cacheB = await openShared(checkoutB, await tempRoot('pickle-home-b'))

    expect(cacheB.projectKey).toBe(cacheA.projectKey)
    expect(await cacheB.read(older.key)).toBeUndefined()
    expect(await cacheB.read(newer.key)).toBe(newer.source)
    expect(await cacheB.coordination.readCurrent(newer.key)).toMatchObject({
      source: newer.source,
      revision: 1,
    })
  })

  test('recording an unchanged entry again keeps its file as it was', async () => {
    const checkout = await tempRoot('pickle-checkout')
    const cache = await openShared(checkout, await tempRoot('pickle-home'))
    const entry = serialized(cache.projectKey, 'scenario-v1')
    await cache.write(entry, writeMetadata)
    const sharedDirectory = join(checkout, '.pickle', 'cache')
    const before = await directoryTexts(sharedDirectory)

    await cache.write(entry, { ...writeMetadata, sourceRunId: 'run-2' })

    expect(await directoryTexts(sharedDirectory)).toEqual(before)
  })

  test('a read-only view reads shared entries and refuses every change', async () => {
    const checkout = await tempRoot('pickle-checkout')
    const writer = await openShared(checkout, await tempRoot('pickle-home-a'))
    const entry = serialized(writer.projectKey, 'scenario-v1')
    await writer.write(entry, writeMetadata)
    const sharedDirectory = join(checkout, '.pickle', 'cache')
    const before = await directoryTexts(sharedDirectory)

    const view = (
      await openShared(checkout, await tempRoot('pickle-home-b'))
    ).readOnlyView()

    expect(view.readOnly).toBe(true)
    expect(await view.read(entry.key)).toBe(entry.source)
    expect(await view.inspect()).toHaveLength(1)
    await expect(view.write(entry, writeMetadata)).rejects.toThrow('read-only')
    await expect(view.delete(entry.key)).rejects.toThrow('read-only')
    expect(await directoryTexts(sharedDirectory)).toEqual(before)
  })

  test('a corrupt shared file reads as an invalid entry and is deleted with it', async () => {
    const checkout = await tempRoot('pickle-checkout')
    const cache = await openShared(checkout, await tempRoot('pickle-home'))
    const entry = serialized(cache.projectKey, 'scenario-v1')
    await cache.write(entry, writeMetadata)
    await cache.clear()
    const sharedDirectory = join(checkout, '.pickle', 'cache')
    expect(await readdir(sharedDirectory)).toEqual([])

    await cache.write(entry, writeMetadata)
    const [name] = await readdir(sharedDirectory)
    await writeFile(join(sharedDirectory, name ?? ''), '{ not json')
    const fresh = await openShared(checkout, await tempRoot('pickle-home-2'))

    expect(await fresh.read(entry.key)).toBe('{ not json')
    await fresh.delete(entry.key)
    expect(await readdir(sharedDirectory)).toEqual([])
  })

  test('without a project id the cache stays local to the checkout', async () => {
    const checkout = await tempRoot('pickle-checkout')
    const cache = await openProjectExecutionCache({
      projectRoot: checkout,
      sharedDirectory: join(checkout, '.pickle', 'cache'),
      cacheRoot: await tempRoot('pickle-home'),
    })

    expect(cache.projectKey).toBe(localProjectKey(checkout))
    expect(cache.sharedDirectory).toBeUndefined()
    await cache.write(serialized(cache.projectKey, 'v1'), writeMetadata)
    await expect(readdir(join(checkout, '.pickle'))).rejects.toThrow()
  })
})
