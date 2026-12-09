import type { SuiteHealth } from '@pickle-spec/runner'
import {
  defaultSuiteHealthWindowSize,
  type SuiteHealthQuery,
  suiteHealthSchema,
} from '@pickle-spec/runner/schemas'
import { useEffect, useState } from 'react'
import type { StudioApi } from '../../lib/studio-api'
import type { StudioRunsIndex } from '../../server/contracts'
import { reasonMessage } from '../runs/result/result-presentation'

export type SuiteHealthState =
  | { kind: 'loading' }
  | { kind: 'ready'; health: SuiteHealth }
  | { kind: 'error'; message: string }

type LoadedSuiteHealth = { path: string; state: SuiteHealthState }

/** The Studio API path for a suite health query. */
export function suiteHealthPath(query: SuiteHealthQuery): string {
  const parameters = new URLSearchParams({
    runs: String(query.runs ?? defaultSuiteHealthWindowSize),
  })
  if (query.suite) parameters.set('suite', query.suite)
  if (query.profile) parameters.set('profile', query.profile)
  if (query.revision) parameters.set('revision', query.revision)
  return `/api/history/health?${parameters}`
}

/**
 * Loads suite health for the query and reloads it when the Runs index
 * reloads, for example because a Test run finished.
 */
export function useSuiteHealth(
  api: StudioApi,
  query: SuiteHealthQuery,
  runsIndex: StudioRunsIndex | undefined,
): SuiteHealthState {
  const path = suiteHealthPath(query)
  const [loaded, setLoaded] = useState<LoadedSuiteHealth>()
  useEffect(() => {
    let cancelled = false
    api(path, suiteHealthSchema).then(
      (health) => {
        if (!cancelled) setLoaded({ path, state: { kind: 'ready', health } })
      },
      (cause: unknown) => {
        if (!cancelled) {
          setLoaded({
            path,
            state: { kind: 'error', message: reasonMessage(cause) },
          })
        }
      },
    )
    return () => {
      cancelled = true
    }
  }, [api, path, runsIndex])
  // A reload for the same query keeps the figures on screen; a new query
  // shows loading instead of figures measured for other filters.
  return loaded?.path === path ? loaded.state : { kind: 'loading' }
}
