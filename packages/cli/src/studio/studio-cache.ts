import { defaultExecutionCacheMaxBytes } from '@pickle-spec/runner'
import type { StudioExecutionCacheGateway } from '@pickle-spec/studio'
import { openProjectCache } from '../execution-cache/project-cache'

interface StudioExecutionCacheConfig {
  projectId?: string
  cache?: { maxBytes?: number }
}

export function createStudioExecutionCacheGateway(
  projectRoot: string,
  loadConfig: () => Promise<StudioExecutionCacheConfig>,
  cacheRoot = process.env.PICKLE_CACHE_ROOT,
): StudioExecutionCacheGateway {
  async function openCache() {
    const config = await loadConfig()
    const cache = await openProjectCache({
      root: projectRoot,
      config,
      cacheRoot,
    })
    return {
      cache,
      projectId: config.projectId,
      maxBytes: config.cache?.maxBytes ?? defaultExecutionCacheMaxBytes,
    }
  }

  return {
    async inspect() {
      const { cache, maxBytes, projectId } = await openCache()
      const inspection = {
        projectKey: cache.projectKey,
        maxBytes,
        entries: await cache.inspect(),
      }
      return cache.sharedDirectory
        ? {
            ...inspection,
            projectId,
            sharedDirectory: cache.sharedDirectory,
          }
        : inspection
    },
    async clear() {
      const { cache } = await openCache()
      const entries = await cache.inspect()
      await cache.clear()
      return { clearedEntries: entries.length }
    },
  }
}
