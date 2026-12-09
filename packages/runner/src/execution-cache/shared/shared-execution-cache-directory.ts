import { randomUUID } from 'node:crypto'
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  type ExecutionCacheEntryMetadata,
  type ExecutionCacheKey,
  type ExecutionCacheWriteMetadata,
  executionCacheKeySchema,
  type SerializedExecutionCacheEnvelope,
} from '../execution-cache'
import {
  executionCacheDigest,
  executionCacheKeyDigest,
} from '../local/local-execution-cache-records'
import { hasCode } from '../../execution-plans/local-plan-files'

/**
 * A directory of Execution cache entries that can be committed or shared: one
 * readable JSON file per Scenario and execution target profile. Files hold the
 * validated envelope and how it was recorded, never usage counters, so
 * reading an entry never changes a file.
 */
export interface SharedExecutionCacheDirectory {
  directory: string
  read(key: ExecutionCacheKey): Promise<SharedEntryRead | undefined>
  write(
    serialized: SerializedExecutionCacheEnvelope,
    metadata: ExecutionCacheWriteMetadata,
  ): Promise<void>
  delete(key: ExecutionCacheKey): Promise<void>
  list(): Promise<SharedExecutionCacheEntry[]>
  clear(): Promise<number>
}

export interface SharedExecutionCacheEntry {
  source: string
  metadata: ExecutionCacheEntryMetadata
}

/** A file that holds the key's entry, or a slot file that cannot be read. */
export type SharedEntryRead =
  | ({ kind: 'entry' } & SharedExecutionCacheEntry)
  | { kind: 'invalid'; source: string }

const entryFileKind = 'pickle-execution-cache-entry'

const entryFileSchema = z.object({
  kind: z.literal(entryFileKind),
  createdAt: z.string(),
  sourceRunId: z.string(),
  evaluationModel: z.string().optional(),
  evaluationInferenceCount: z.number().int().nonnegative(),
  entry: z.record(z.string(), z.json()),
})

type EntryFile = z.infer<typeof entryFileSchema>

/** One file per Scenario and profile: a newer key replaces the older entry. */
function slotFileName(key: ExecutionCacheKey): string {
  const slot = JSON.stringify([
    key.projectKey,
    key.scenarioId,
    key.executionTargetProfileId,
  ])
  return `${executionCacheDigest(slot)}.json`
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

function parseEntryFile(
  text: string,
): { file: EntryFile; key: ExecutionCacheKey } | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  const file = entryFileSchema.safeParse(value).data
  const key = file
    ? executionCacheKeySchema.safeParse(file.entry.key).data
    : undefined
  return file && key ? { file, key } : undefined
}

function sharedEntry(
  file: EntryFile,
  key: ExecutionCacheKey,
): SharedExecutionCacheEntry {
  const source = JSON.stringify(file.entry)
  const metadata: ExecutionCacheEntryMetadata = {
    key,
    sourceRunId: file.sourceRunId,
    evaluationInferenceCount: file.evaluationInferenceCount,
    createdAt: file.createdAt,
    lastUsedAt: file.createdAt,
    hitCount: 0,
    payloadDigest: executionCacheDigest(source),
    sizeBytes: Buffer.byteLength(source, 'utf8'),
  }
  if (file.evaluationModel) metadata.evaluationModel = file.evaluationModel
  return { source, metadata }
}

/** A slot file holds the key's entry, another key's entry, or nothing usable. */
function slotRead(
  text: string,
  key: ExecutionCacheKey,
): SharedEntryRead | undefined {
  const parsed = parseEntryFile(text)
  if (!parsed) return { kind: 'invalid', source: text }
  return executionCacheKeyDigest(parsed.key) === executionCacheKeyDigest(key)
    ? { kind: 'entry', ...sharedEntry(parsed.file, parsed.key) }
    : undefined
}

function entryFileText(
  serialized: SerializedExecutionCacheEnvelope,
  metadata: ExecutionCacheWriteMetadata,
  createdAt: string,
): string {
  const file = {
    kind: entryFileKind,
    createdAt,
    sourceRunId: metadata.sourceRunId,
    evaluationModel: metadata.evaluationModel,
    evaluationInferenceCount: metadata.evaluationInferenceCount,
    entry: JSON.parse(serialized.source),
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

export function openSharedExecutionCacheDirectory(options: {
  directory: string
  projectKey: string
  now: () => Date
}): SharedExecutionCacheDirectory {
  const { directory, projectKey, now } = options

  async function entryFiles(): Promise<string[]> {
    try {
      const names = await readdir(directory)
      return names.filter((name) => name.endsWith('.json')).toSorted()
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return []
      throw error
    }
  }

  async function projectEntries(): Promise<
    { name: string; entry: SharedExecutionCacheEntry }[]
  > {
    const entries = []
    for (const name of await entryFiles()) {
      const text = await readText(join(directory, name))
      const parsed = text === undefined ? undefined : parseEntryFile(text)
      if (parsed?.key.projectKey !== projectKey) continue
      entries.push({ name, entry: sharedEntry(parsed.file, parsed.key) })
    }
    return entries
  }

  return {
    directory,
    async read(key) {
      const text = await readText(join(directory, slotFileName(key)))
      return text === undefined ? undefined : slotRead(text, key)
    },
    async write(serialized, metadata) {
      const path = join(directory, slotFileName(serialized.key))
      const existing = await readText(path)
      const current =
        existing === undefined ? undefined : parseEntryFile(existing)
      // An unchanged entry keeps its file, so re-recording causes no Git diff.
      if (current && JSON.stringify(current.file.entry) === serialized.source) {
        return
      }
      await mkdir(directory, { recursive: true })
      const temporaryPath = `${path}.${randomUUID()}.tmp`
      try {
        await writeFile(
          temporaryPath,
          entryFileText(serialized, metadata, now().toISOString()),
        )
        await rename(temporaryPath, path)
      } finally {
        await rm(temporaryPath, { force: true })
      }
    },
    async delete(key) {
      const path = join(directory, slotFileName(key))
      const text = await readText(path)
      if (text === undefined) return
      const parsed = parseEntryFile(text)
      if (
        parsed &&
        executionCacheKeyDigest(parsed.key) !== executionCacheKeyDigest(key)
      ) {
        return
      }
      await rm(path, { force: true })
    },
    async list() {
      return (await projectEntries()).map(({ entry }) => entry)
    },
    async clear() {
      const entries = await projectEntries()
      await Promise.all(
        entries.map(({ name }) => rm(join(directory, name), { force: true })),
      )
      return entries.length
    },
  }
}
