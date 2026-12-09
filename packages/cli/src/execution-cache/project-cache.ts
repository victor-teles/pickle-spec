import { resolve } from 'node:path'
import {
  type ExecutionCacheStore,
  openProjectExecutionCache,
  type ProjectExecutionCache,
} from '@pickle-spec/runner'

/** Where a project with a `projectId` keeps shareable entries, relative to its root. */
export const defaultSharedCacheDirectory = '.pickle/cache'

export const cacheModes = ['read-write', 'read-only', 'strict'] as const

/**
 * How a run uses the Execution cache. `strict` is `--cache-only` (no model
 * inference; a missing or stale entry fails the Scenario) that also writes
 * nothing.
 */
export type CacheMode = (typeof cacheModes)[number]

interface ProjectCacheConfig {
  projectId?: string
  cache?: { maxBytes?: number }
}

export interface OpenProjectCacheInput {
  root: string
  config: ProjectCacheConfig
  cacheRoot?: string
  env?: Record<string, string | undefined>
}

/** The shared entry directory: `PICKLE_CACHE_DIR`, else `.pickle/cache`. */
export function sharedCacheDirectory(
  root: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return resolve(
    root,
    env.PICKLE_CACHE_DIR?.trim() || defaultSharedCacheDirectory,
  )
}

/**
 * Opens the project's Execution cache. With a `projectId` its entries are
 * portable and also kept in the shared directory; without one they stay local
 * to this checkout.
 */
export function openProjectCache(
  input: OpenProjectCacheInput,
): Promise<ProjectExecutionCache> {
  const env = input.env ?? process.env
  return openProjectExecutionCache({
    projectRoot: input.root,
    projectId: input.config.projectId,
    sharedDirectory: sharedCacheDirectory(input.root, env),
    cacheRoot: input.cacheRoot ?? env.PICKLE_CACHE_ROOT,
    maxBytes: input.config.cache?.maxBytes,
  })
}

export function isContinuousIntegration(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = env.CI?.trim().toLowerCase()
  return Boolean(value) && value !== 'false' && value !== '0'
}

/**
 * The write mode when `--cache-mode` is not given: a shared cache is
 * read-only in CI, so CI never changes committed entries by accident.
 * Everything else reads and writes, as before plan 012.
 */
export function defaultCacheMode(
  cache: Pick<ProjectExecutionCache, 'sharedDirectory'>,
  env: Record<string, string | undefined> = process.env,
): Exclude<CacheMode, 'strict'> {
  return cache.sharedDirectory && isContinuousIntegration(env)
    ? 'read-only'
    : 'read-write'
}

/** The store a run uses for a mode. */
export function cacheStoreForMode(
  cache: ProjectExecutionCache,
  mode: CacheMode,
): ExecutionCacheStore {
  return mode === 'read-write' ? cache : cache.readOnlyView()
}
