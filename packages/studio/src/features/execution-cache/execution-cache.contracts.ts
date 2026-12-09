import type { ExecutionCacheEntryMetadata } from '@pickle-spec/runner'

export interface StudioExecutionCacheInspection {
  projectKey: string
  /** Present when entries are shared through a directory (plan 012). */
  projectId?: string
  /** Absolute directory of shareable entry files. */
  sharedDirectory?: string
  maxBytes: number
  entries: readonly ExecutionCacheEntryMetadata[]
}

export interface StudioExecutionCacheGateway {
  inspect(): Promise<StudioExecutionCacheInspection>
  clear(): Promise<{ clearedEntries: number }>
}
