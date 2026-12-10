import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readRunArchive } from '../../../../index'
import {
  emptyArchive,
  importRunArchive,
  openTestRunStore,
  passedResult,
  scenarioFinished,
  tempRoot,
  writeRunArchive,
} from './fixtures'

test('shard coordinates and merge provenance round-trip through materialization, archive, and import', async () => {
  const sourceRoot = await tempRoot()
  const targetRoot = await tempRoot()
  try {
    const store = openTestRunStore({
      root: sourceRoot,
      createId: () => 'run-shard-2',
      now: () => new Date('2026-08-15T12:00:00.000Z'),
    })
    const run = await store.create({
      shard: { index: 2, total: 3 },
      mergedFrom: ['run-a', 'run-b'],
    })
    await run.append(scenarioFinished(passedResult()))
    const manifest = await run.materialize()
    expect(manifest).toMatchObject({
      shard: { index: 2, total: 3 },
      mergedFrom: ['run-a', 'run-b'],
    })
    expect(await (await store.open(run.id)).materialize()).toMatchObject({
      shard: { index: 2, total: 3 },
      mergedFrom: ['run-a', 'run-b'],
    })

    const archivePath = join(sourceRoot, 'shard.json')
    await writeRunArchive({
      root: sourceRoot,
      runId: run.id,
      outputPath: archivePath,
    })
    const archive = await readRunArchive(archivePath)
    expect(archive.manifest.shard).toEqual({ index: 2, total: 3 })
    expect(archive.events[0]).toMatchObject({
      type: 'run-started',
      run: { shard: { index: 2, total: 3 }, mergedFrom: ['run-a', 'run-b'] },
    })

    const imported = await importRunArchive({ root: targetRoot, archivePath })
    expect(imported.manifest).toMatchObject({
      id: 'run-shard-2',
      shard: { index: 2, total: 3 },
      mergedFrom: ['run-a', 'run-b'],
    })
  } finally {
    await rm(sourceRoot, { recursive: true, force: true })
    await rm(targetRoot, { recursive: true, force: true })
  }
})

test('rejects an archive whose manifest shard differs from its run-started event', async () => {
  const root = await tempRoot()
  try {
    const archive = emptyArchive('run-mismatched-shard')
    const mismatched = {
      ...archive,
      manifest: { ...archive.manifest, shard: { index: 1, total: 3 } },
      events: [
        {
          ...archive.events[0],
          run: {
            ...archive.events[0]?.run,
            shard: { index: 2, total: 3 },
          },
        },
      ],
    }
    const archivePath = join(root, 'mismatched.json')
    await Bun.write(archivePath, JSON.stringify(mismatched))

    await expect(readRunArchive(archivePath)).rejects.toThrow(
      'Run archive manifest must match its run-started event',
    )

    const missingProvenance = {
      ...archive,
      manifest: { ...archive.manifest, mergedFrom: ['run-a'] },
    }
    await Bun.write(archivePath, JSON.stringify(missingProvenance))
    await expect(readRunArchive(archivePath)).rejects.toThrow(
      'Run archive manifest must match its run-started event',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects a shard index above the shard total', async () => {
  const root = await tempRoot()
  try {
    const archive = emptyArchive('run-invalid-shard')
    const invalid = {
      ...archive,
      manifest: { ...archive.manifest, shard: { index: 4, total: 3 } },
      events: [
        {
          ...archive.events[0],
          run: { ...archive.events[0]?.run, shard: { index: 4, total: 3 } },
        },
      ],
    }
    const archivePath = join(root, 'invalid.json')
    await Bun.write(archivePath, JSON.stringify(invalid))

    await expect(readRunArchive(archivePath)).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an archive written without shard or merge fields still imports', async () => {
  const root = await tempRoot()
  try {
    const archivePath = join(root, 'plain.json')
    await Bun.write(archivePath, JSON.stringify(emptyArchive('run-plain')))

    const imported = await importRunArchive({ root, archivePath })
    expect(imported.manifest.id).toBe('run-plain')
    expect(imported.manifest.shard).toBeUndefined()
    expect(imported.manifest.mergedFrom).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
