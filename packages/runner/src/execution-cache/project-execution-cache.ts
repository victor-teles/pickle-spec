import {
  type ExecutionCacheEntryMetadata,
  type ExecutionCacheKey,
  type ExecutionCacheStore,
  serializeStoredExecutionCacheEnvelope,
} from './execution-cache'
import {
  type LocalExecutionCache,
  type LocalExecutionCacheOptions,
  openLocalExecutionCacheParts,
} from './local-execution-cache'
import { executionCacheKeyDigest } from './local/local-execution-cache-records'
import {
  openSharedExecutionCacheDirectory,
  type SharedExecutionCacheDirectory,
} from './shared/shared-execution-cache-directory'

export interface ProjectExecutionCacheOptions extends LocalExecutionCacheOptions {
  /**
   * The directory of shareable entry files. It is used only with a
   * `projectId`: without one, keys belong to this checkout.
   */
  sharedDirectory?: string
}

/** A store that never writes; the runner reports `would-update` instead. */
export interface ReadOnlyExecutionCache extends ExecutionCacheStore {
  projectKey: string
  readOnly: true
}

export interface ProjectExecutionCache extends LocalExecutionCache {
  /** Where shareable entries are read and written, when the project has one. */
  sharedDirectory?: string
  /** The same entries, read without writing anything. */
  readOnlyView(): ReadOnlyExecutionCache
}

function readOnlyError(): Error {
  return new Error('The Execution cache is read-only for this run')
}

/**
 * Lists entries from both stores. The local copy of an entry wins because it
 * also records usage (last used and hits).
 */
async function inspectEntries(
  local: Pick<ExecutionCacheStore, 'inspect'>,
  shared: SharedExecutionCacheDirectory | undefined,
): Promise<ExecutionCacheEntryMetadata[]> {
  const localEntries = await local.inspect()
  if (!shared) return localEntries
  const localKeys = new Set(
    localEntries.map((entry) => executionCacheKeyDigest(entry.key)),
  )
  const sharedOnly = (await shared.list())
    .map((entry) => entry.metadata)
    .filter((entry) => !localKeys.has(executionCacheKeyDigest(entry.key)))
  return [...localEntries, ...sharedOnly]
}

/**
 * Opens the project's Execution cache. The local SQLite cache is the working
 * copy and coordinates concurrent writers. With a shared directory, an entry
 * found there is imported when the working copy has none for its key, and
 * every stored write is also written there, so the directory can be committed
 * and replayed from another checkout or CI.
 */
export async function openProjectExecutionCache(
  options: ProjectExecutionCacheOptions,
): Promise<ProjectExecutionCache> {
  const { entries, coordination } = await openLocalExecutionCacheParts(options)
  const { projectKey } = entries
  const shared =
    options.projectId !== undefined && options.sharedDirectory
      ? openSharedExecutionCacheDirectory({
          directory: options.sharedDirectory,
          projectKey,
          now: options.now ?? (() => new Date()),
        })
      : undefined

  async function importShared(key: ExecutionCacheKey): Promise<void> {
    const found = await shared?.read(key)
    if (found?.kind !== 'entry') return
    const serialized = serializeStoredExecutionCacheEnvelope(found.source, key)
    if (serialized) await entries.insertIfAbsent(serialized, found.metadata)
  }

  async function readSharedSource(
    key: ExecutionCacheKey,
  ): Promise<string | undefined> {
    return (await shared?.read(key))?.source
  }

  const readOnlyView = (): ReadOnlyExecutionCache => ({
    projectKey,
    readOnly: true,
    async read(key) {
      const current = await coordination.readCurrent(key)
      return current?.source ?? (await readSharedSource(key))
    },
    write: () => Promise.reject(readOnlyError()),
    delete: () => Promise.reject(readOnlyError()),
    clear: () => Promise.reject(readOnlyError()),
    inspect: () => inspectEntries(entries, shared),
  })

  if (!shared) {
    return {
      ...entries,
      coordination,
      readOnlyView,
    }
  }

  return {
    projectKey,
    sharedDirectory: shared.directory,
    readOnlyView,
    async read(key) {
      await importShared(key)
      return (await entries.read(key)) ?? (await readSharedSource(key))
    },
    async write(serialized, metadata) {
      const result = await entries.write(serialized, metadata)
      if (result.stored) await shared.write(serialized, metadata)
      return result
    },
    async delete(key) {
      await entries.delete(key)
      await shared.delete(key)
    },
    inspect: () => inspectEntries(entries, shared),
    async clear() {
      await entries.clear()
      await shared.clear()
    },
    coordination: {
      ...coordination,
      async readCurrent(key) {
        await importShared(key)
        return coordination.readCurrent(key)
      },
      async publish(lease, serialized, metadata) {
        const result = await coordination.publish(lease, serialized, metadata)
        if (result.published && result.stored) {
          await shared.write(serialized, metadata)
        }
        return result
      },
    },
  }
}
