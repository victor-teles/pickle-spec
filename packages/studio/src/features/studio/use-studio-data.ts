import { useCallback, useEffect, useState } from 'react'
import { studioApi } from '../../lib/studio-api'
import type {
  StudioLatestResults,
  StudioProject,
  StudioRunsIndex,
} from '../../server/contracts'
import { latestResultsSchema } from '../history/history.schemas'
import { getStudioProject } from '../project/project.functions'
import { reasonMessage } from '../runs/result/result-presentation'
import { getStudioRuns } from '../runs/runs.functions'

interface InitialStudioDataInput {
  reportError: (cause: unknown) => void
  setProject: (project: StudioProject) => void
  setRunsIndex: (runs: StudioRunsIndex) => void
}

// Last results decorate the Specification view; history may be unavailable.
async function loadLatestResults(): Promise<StudioLatestResults | undefined> {
  try {
    return await studioApi('/api/history/latest-results', latestResultsSchema)
  } catch {
    return undefined
  }
}

function useInitialStudioData(input: InitialStudioDataInput): void {
  const { reportError, setProject, setRunsIndex } = input
  useEffect(() => {
    let cancelled = false
    Promise.all([getStudioProject(), getStudioRuns()]).then(
      ([projectValue, runsValue]) => {
        if (cancelled) return
        setProject(projectValue)
        setRunsIndex(runsValue)
      },
      (cause: unknown) => {
        if (!cancelled) reportError(cause)
      },
    )
    return () => {
      cancelled = true
    }
  }, [reportError, setProject, setRunsIndex])
}

export function useStudioData() {
  const [project, setProject] = useState<StudioProject>()
  const [runsIndex, setRunsIndex] = useState<StudioRunsIndex>()
  const [latestResults, setLatestResults] = useState<StudioLatestResults>()
  const [error, setError] = useState<string>()

  const clearError = useCallback(() => setError(undefined), [])

  const reportError = useCallback((cause: unknown) => {
    setError(reasonMessage(cause))
  }, [])

  const reloadProject = useCallback(async () => {
    const value = await getStudioProject()
    setProject(value)
    return value
  }, [])

  const reloadLatestResults = useCallback(async () => {
    setLatestResults(await loadLatestResults())
  }, [])

  const reloadRunsIndex = useCallback(async () => {
    const value = await getStudioRuns()
    setRunsIndex(value)
    void reloadLatestResults()
    return value
  }, [reloadLatestResults])

  useInitialStudioData({ reportError, setProject, setRunsIndex })
  useEffect(() => {
    void reloadLatestResults()
  }, [reloadLatestResults])

  async function retryProject() {
    setError(undefined)
    try {
      await reloadProject()
    } catch (reason) {
      reportError(reason)
    }
  }

  function registerActiveRun(runId: string) {
    setRunsIndex((current) =>
      current
        ? {
            ...current,
            activeRunIds: [...new Set([...current.activeRunIds, runId])],
          }
        : current,
    )
  }

  return {
    clearError,
    error,
    latestResults,
    project,
    registerActiveRun,
    reloadProject,
    reloadRunsIndex,
    reportError,
    retryProject,
    runsIndex,
    setErrorMessage: setError,
    setProject,
  }
}
