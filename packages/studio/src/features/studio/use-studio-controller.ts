import { useCallback, useEffect, useState } from 'react'
import { studioApi } from '../../lib/studio-api'
import type {
  StudioRunRequest,
  StudioSpecification,
} from '../../server/contracts'
import { runScope } from '../runs/run-control-model'
import { useLiveRun } from '../runs/use-live-run'
import { useSpecificationSelection } from '../specifications/use-specification-selection'
import type { CurrentScenario } from './command-palette'
import { useShortcutListKey } from './shortcuts-dialog'
import { useCommandPalette } from './use-command-palette'
import { useStudioData } from './use-studio-data'
import { type StudioArea, useStudioNavigation } from './use-studio-navigation'

const noSpecifications: readonly StudioSpecification[] = []

interface StudioActionsInput {
  commandPalette: ReturnType<typeof useCommandPalette>
  navigation: ReturnType<typeof useStudioNavigation>
  run: ReturnType<typeof useLiveRun>
}

function studioActions({
  commandPalette,
  navigation,
  run,
}: StudioActionsInput) {
  return {
    cancelCurrentRun: () => void run.cancelRun(),
    cancelRun: (activeRunId: string) => void run.cancelRun(activeRunId),
    pauseCurrentRun: () => void run.pauseRun(),
    pauseRun: (activeRunId: string) => void run.pauseRun(activeRunId),
    resumeCurrentRun: () => void run.resumeRun(),
    resumeRun: (activeRunId: string) => void run.resumeRun(activeRunId),
    jumpRun: (activeRunId: string) =>
      navigation.navigate({ kind: 'run', runId: activeRunId }),
    openCommands: () => commandPalette.setVisibility(true),
    refreshSpecification: (specification: StudioSpecification) =>
      void run.startNewRun({
        paths: [specification.uri],
        refreshCache: true,
      }),
    selectArea: (area: StudioArea) => navigation.showArea(area),
    startAll: () => void run.startNewRun({}),
    startNewRun: (request: StudioRunRequest) => void run.startNewRun(request),
    startScenario: ({ specification, scenario }: CurrentScenario) =>
      void run.startNewRun({
        paths: [specification.uri],
        scenarioId: scenario.id,
      }),
    startSpecification: (specification: StudioSpecification) =>
      void run.startNewRun({ paths: [specification.uri] }),
  }
}

export function useStudioController() {
  const data = useStudioData()
  const navigation = useStudioNavigation()
  const commandPalette = useCommandPalette()
  const [selectedProfileId, setSelectedProfileId] = useState<string>()
  const [newSpecificationOpen, setNewSpecificationOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const openShortcuts = useCallback(() => setShortcutsOpen(true), [])
  useShortcutListKey(openShortcuts)
  const activeProfileId =
    selectedProfileId && data.project?.profiles.includes(selectedProfileId)
      ? selectedProfileId
      : undefined

  const selection = useSpecificationSelection({
    navigate: navigation.navigate,
    route: navigation.route,
    specifications: data.project?.specifications ?? noSpecifications,
  })
  const scope = runScope(
    selection.selected,
    selection.currentScenarioContext?.scenario,
  )
  const authoring = navigation.route.kind === 'specification-edit'
  const selectedSpecificationId = selection.selected?.id
  const setAuthoring = useCallback(
    (editing: boolean) => {
      if (!selectedSpecificationId) return
      navigation.navigate({
        kind: editing ? 'specification-edit' : 'specification',
        specificationId: selectedSpecificationId,
      })
    },
    [navigation.navigate, selectedSpecificationId],
  )
  const run = useLiveRun({
    activeProfileId,
    api: studioApi,
    onClearError: data.clearError,
    onError: data.reportError,
    onInspectResult: (location) =>
      navigation.navigate({ kind: 'run', runId: location.runId, location }),
    registerActiveRun: data.registerActiveRun,
    reloadRunsIndex: data.reloadRunsIndex,
    runsIndex: data.runsIndex,
    selectedSpecificationUri: selection.selected?.uri,
  })
  useEffect(() => {
    if (data.project) run.clearReadinessAttempt()
  }, [data.project, run.clearReadinessAttempt])

  return {
    actions: studioActions({ commandPalette, navigation, run }),
    activeProfileId,
    authoring,
    commandPalette,
    data,
    navigation,
    newSpecification: {
      open: newSpecificationOpen,
      setOpen: setNewSpecificationOpen,
    },
    run,
    runScope: scope,
    selection,
    setAuthoring,
    shortcuts: { open: shortcutsOpen, setOpen: setShortcutsOpen },
    setSelectedProfileId,
  }
}
