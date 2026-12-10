import {
  executionCacheProjectKey,
  resolveLocalProjectStorage,
} from '../storage/local-project-storage'
import type {
  ExecutionCacheCoordination,
  ExecutionCacheStore,
} from './execution-cache'
import {
  createLocalExecutionCacheCoordination,
  type ExecutionCacheLeaseTiming,
} from './local/local-execution-cache-coordination'
import { openLocalExecutionCacheDatabase } from './local/local-execution-cache-database'
import {
  createLocalExecutionCacheEntries,
  type LocalExecutionCacheEntries,
} from './local/local-execution-cache-entries'

export type { ExecutionCacheLeaseTiming } from './local/local-execution-cache-coordination'

export interface LocalExecutionCacheOptions {
  projectRoot: string
  /** Keys entries on this project id instead of the checkout (plan 012). */
  projectId?: string
  cacheRoot?: string
  maxBytes?: number
  now?: () => Date
  leaseTiming?: Partial<ExecutionCacheLeaseTiming>
}

export interface LocalExecutionCache extends ExecutionCacheStore {
  projectKey: string
  coordination: ExecutionCacheCoordination
}

export const defaultExecutionCacheMaxBytes = 100 * 1024 * 1024

export async function openLocalExecutionCache(
  options: LocalExecutionCacheOptions,
): Promise<LocalExecutionCache> {
  const { entries, coordination } = await openLocalExecutionCacheParts(options)
  return { ...entries, coordination }
}

/** The local cache's parts, for stores that build on it. */
export async function openLocalExecutionCacheParts(
  options: LocalExecutionCacheOptions,
): Promise<{
  entries: LocalExecutionCacheEntries & { projectKey: string }
  coordination: ExecutionCacheCoordination
}> {
  const projectKey = executionCacheProjectKey(
    options.projectRoot,
    options.projectId,
  )
  const databasePath = options.cacheRoot
    ? resolveLocalProjectStorage(options.projectRoot, options.cacheRoot)
        .executionCachePath
    : resolveLocalProjectStorage(options.projectRoot).executionCachePath
  const maxBytes = options.maxBytes ?? defaultExecutionCacheMaxBytes
  const now = options.now ?? (() => new Date())
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error(
      'Execution cache maxBytes must be an integer greater than 0',
    )
  }
  const database = await openLocalExecutionCacheDatabase(databasePath)
  const entries = createLocalExecutionCacheEntries({
    database,
    projectKey,
    maxBytes,
    now,
  })
  const coordination = createLocalExecutionCacheCoordination({
    database,
    projectKey,
    maxBytes,
    now,
    timing: options.leaseTiming,
  })
  return { entries: { projectKey, ...entries }, coordination }
}
