import type { ReactNode } from 'react'
import { Button } from '../../components/ui/button'
import { studioApi } from '../../lib/studio-api'
import { NewSpecificationDialog } from '../documents/new-specification-dialog'
import { FirstRunOnboarding } from '../onboarding/first-run-onboarding'
import {
  firstRunOnboardingState,
  type SettingsLink,
} from '../onboarding/first-run-onboarding-model'
import { useFirstRunGuide } from '../onboarding/use-first-run-guide'
import {
  failedOnlyRun,
  runBlock,
  runScopeRequest,
} from '../runs/run-control-model'
import { RunSplitButton } from '../runs/run-split-button'
import { RunsArea } from '../runs/runs'
import { SettingsPanel } from '../settings/settings'
import { SpecificationsScreen } from '../specifications/specifications-screen'
import { specificationResultCells } from '../specifications/specification-result-cells'
import {
  type SpecificationsWorkbenchModel,
  specificationsWorkbenchModel,
} from '../specifications/specifications-workbench-model'
import { CommandPalette } from './command-palette'
import type { StudioRoute } from './studio-route'
import { ShortcutsDialog } from './shortcuts-dialog'
import { StudioNotFound } from './studio-not-found'
import { StudioTopbar } from './studio-topbar'
import { useStudioController } from './use-studio-controller'

type RunsRoute = Extract<
  StudioRoute,
  { kind: 'runs' | 'run' | 'result' | 'artifact' }
>

function isRunsRoute(route: StudioRoute): route is RunsRoute {
  return ['runs', 'run', 'result', 'artifact'].includes(route.kind)
}

type StudioController = ReturnType<typeof useStudioController>

function StudioSpecificationsArea(props: {
  studio: StudioController
  workbench: SpecificationsWorkbenchModel
}) {
  const { studio } = props
  const { data } = studio
  if (!data.project) return null
  const liveCells = studio.run.cells
  const liveSpecificationUri = studio.selection.selected?.uri
  return (
    <SpecificationsScreen
      api={studioApi}
      runControl={<StudioRunControl studio={studio} />}
      onNewSpecification={() => studio.newSpecification.setOpen(true)}
      registerNavigationGuard={studio.navigation.setNavigationGuard}
      results={{
        cellsFor: (specification) =>
          specificationResultCells({
            latest: data.latestResults,
            live:
              specification.uri === liveSpecificationUri
                ? liveCells
                : undefined,
            specification,
          }),
        onOpenResult: (location) =>
          studio.navigation.navigate({
            kind: 'run',
            runId: location.runId,
            location,
          }),
        truncated: data.latestResults?.truncated ?? false,
      }}
      authoring={studio.authoring}
      error={data.error}
      onAuthoringChange={studio.setAuthoring}
      onError={data.setErrorMessage}
      onReloadProject={data.reloadProject}
      project={data.project}
      run={{
        onCancel: studio.actions.cancelCurrentRun,
        onPauseRun: studio.actions.pauseCurrentRun,
        onResumeRun: studio.actions.resumeCurrentRun,
        pause: studio.run.activeLive?.pause,
        onDismissFinishedRun: studio.run.dismissFinishedRun,
        onInspectLocation: studio.run.inspectLocation,
        onInspectTimelineEntry: studio.run.inspectTimelineEntry,
        onPauseFollowing: studio.run.pauseFollowing,
        onResumeFollowing: studio.run.resumeFollowing,
        onRun: studio.actions.startNewRun,
        onSelectInspectorTab: studio.run.selectInspectorTab,
        origin: studio.run.origin,
        runId: studio.run.runId,
        running: studio.run.running,
      }}
      selection={{
        currentScenario: studio.selection.currentScenarioContext?.scenario,
        focusRequest:
          studio.selection.focus?.kind === 'scenario'
            ? studio.selection.focus.request
            : 0,
        headingRef: studio.selection.headingRef,
        missing: studio.selection.missing,
        onSelectScenario: studio.selection.jumpToSpecification,
        onSelect: studio.selection.selectSpecification,
        selected: studio.selection.selected,
      }}
      workbench={props.workbench}
    />
  )
}

function StudioRunControl({ studio }: { studio: StudioController }) {
  const { data } = studio
  if (!data.project) return null
  const scope = studio.runScope
  return (
    <RunSplitButton
      activeProfileId={studio.activeProfileId}
      block={runBlock(data.project, scope)}
      canCancel={studio.run.running && Boolean(studio.run.runId)}
      failedOnly={failedOnlyRun(data.runsIndex, scope)}
      onCancel={studio.actions.cancelCurrentRun}
      onOpenSettings={(section) =>
        studio.navigation.navigate({ kind: 'settings', section })
      }
      onRun={studio.actions.startNewRun}
      onSelectProfile={studio.setSelectedProfileId}
      profiles={data.project.profiles}
      running={studio.run.running}
      scope={scope}
      suites={data.project.suites}
    />
  )
}

function StudioAreaContent(props: {
  studio: StudioController
  workbench: SpecificationsWorkbenchModel
}) {
  const { studio } = props
  const { data, navigation } = studio
  if (!data.project) return null
  if (navigation.view === 'NotFound') {
    return (
      <StudioNotFound onGoHome={() => navigation.showArea('Specifications')} />
    )
  }
  if (navigation.route.kind === 'settings') {
    return (
      <div className="studio-stage min-h-0 flex-1 overflow-auto">
        <SettingsPanel
          project={data.project}
          api={studioApi}
          onProject={data.setProject}
          onError={data.setErrorMessage}
          section={navigation.route.section}
          field={navigation.route.field}
        />
      </div>
    )
  }
  if (navigation.area === 'Runs' && isRunsRoute(navigation.route)) {
    return (
      <div className="studio-stage flex min-h-0 flex-1 overflow-hidden">
        <RunsArea
          api={studioApi}
          index={data.runsIndex}
          project={data.project}
          route={navigation.route}
          runsBlocked={studio.run.running}
          onCancel={studio.actions.cancelRun}
          onPause={studio.actions.pauseRun}
          onResume={studio.actions.resumeRun}
          onError={data.setErrorMessage}
          onNavigate={navigation.navigate}
          onRerun={studio.run.startRun}
          reloadIndex={data.reloadRunsIndex}
        />
      </div>
    )
  }
  return (
    <StudioSpecificationsArea studio={studio} workbench={props.workbench} />
  )
}

function StudioWorkspace({ studio }: { studio: StudioController }) {
  const { data } = studio
  const firstRunGuide = useFirstRunGuide()
  if (!data.project) return null
  const workbench = specificationsWorkbenchModel({
    live: studio.run.activeLive,
    runsIndex: data.runsIndex,
    specifications: data.project.specifications,
  })
  const specificationsWorkbenchVisible =
    studio.navigation.area === 'Specifications' && !studio.authoring
  const batchWorkbenchVisible =
    workbench.kind === 'batch' && specificationsWorkbenchVisible

  function handleOpenSettings(link?: SettingsLink) {
    if (!link) {
      studio.actions.selectArea('Settings')
      return
    }
    studio.navigation.navigate({
      kind: 'settings',
      section: link.section,
      field: link.field,
    })
  }

  const firstRunInput = {
    activeProfileId: studio.activeProfileId,
    currentSpecification: studio.selection.selected,
    project: data.project,
    readinessAttempt: studio.run.readinessAttempt,
    running: studio.run.running,
    runsIndex: data.runsIndex,
  }
  const firstRunGuideHidden =
    firstRunGuide.dismissed &&
    firstRunOnboardingState(firstRunInput).kind !== 'complete'

  const scope = studio.runScope
  const failedOnly = failedOnlyRun(data.runsIndex, scope)

  return (
    <div className="studio-shell flex h-screen flex-col overflow-hidden">
      <CommandPalette
        activeProfileId={studio.activeProfileId}
        currentScenario={studio.selection.currentScenarioContext}
        currentSpecification={studio.selection.selected}
        index={data.runsIndex}
        open={studio.commandPalette.open}
        project={data.project}
        running={studio.run.running}
        failedOnlyAvailable={failedOnly.available}
        onCancelRun={studio.actions.cancelRun}
        onEditSpecification={() => studio.setAuthoring(true)}
        onNavigate={studio.actions.selectArea}
        onNewSpecification={() => studio.newSpecification.setOpen(true)}
        onReplayOnly={() =>
          studio.actions.startNewRun({
            ...runScopeRequest(scope),
            cacheOnly: true,
          })
        }
        onRunFailedOnly={() => {
          if (failedOnly.available) {
            studio.actions.startNewRun(failedOnly.request)
          }
        }}
        onShowShortcuts={() => studio.shortcuts.setOpen(true)}
        firstRunGuideHidden={firstRunGuideHidden}
        onShowFirstRunGuide={firstRunGuide.reopen}
        onJumpRun={studio.actions.jumpRun}
        onJumpSpecification={studio.selection.jumpToSpecification}
        onOpenChange={studio.commandPalette.setVisibility}
        onRefreshSpecification={studio.actions.refreshSpecification}
        onSelectProfile={studio.setSelectedProfileId}
        onStartAll={studio.actions.startAll}
        onStartScenario={studio.actions.startScenario}
        onStartSpecification={studio.actions.startSpecification}
      />
      <StudioTopbar
        view={studio.navigation.view}
        projectName={data.project.name}
        running={studio.run.running && !batchWorkbenchVisible}
        onAreaChange={studio.actions.selectArea}
        onOpenCommands={studio.actions.openCommands}
      />
      {studio.authoring ? null : (
        <FirstRunOnboarding
          {...firstRunInput}
          dismissed={firstRunGuide.dismissed}
          focusRequest={firstRunGuide.focusRequest}
          onDismiss={firstRunGuide.dismiss}
          onNewSpecification={() => studio.newSpecification.setOpen(true)}
          onOpenSettings={handleOpenSettings}
          onRun={async (request) => {
            await studio.run.startRun(request)
          }}
        />
      )}
      <StudioAreaContent studio={studio} workbench={workbench} />
      <NewSpecificationDialog
        api={studioApi}
        existingUris={data.project.specifications.map(
          (specification) => specification.uri,
        )}
        onCreated={(uri) => {
          void data.reloadProject().then((project) => {
            studio.selection.selectCreatedSpecification(
              project.specifications,
              uri,
            )
          })
        }}
        onOpenChange={studio.newSpecification.setOpen}
        onOpenCredentials={() =>
          studio.navigation.navigate({
            kind: 'settings',
            section: 'credentials',
          })
        }
        open={studio.newSpecification.open}
        proposalsAvailable={data.project.proposalsAvailable ?? false}
      />
      <ShortcutsDialog
        open={studio.shortcuts.open}
        onOpenChange={studio.shortcuts.setOpen}
      />
    </div>
  )
}

export function StudioApp({ loadingFallback }: { loadingFallback: ReactNode }) {
  const studio = useStudioController()
  const { data } = studio

  if (data.error && !data.project) {
    return <InitialErrorState error={data.error} onRetry={data.retryProject} />
  }
  if (!data.project) return loadingFallback

  return <StudioWorkspace studio={studio} />
}

type InitialErrorStateProps = {
  error: string
  onRetry: () => Promise<void>
}

function InitialErrorState(props: InitialErrorStateProps) {
  function handleRetry() {
    void props.onRetry()
  }

  return (
    <main className="studio-shell flex min-h-screen items-center justify-center p-4">
      <div className="max-w-lg space-y-4 rounded-xl border border-border bg-card p-4 shadow-[0_16px_48px_rgb(0_0_0/0.32)]">
        <p role="alert" className="text-sm text-destructive">
          {props.error}
        </p>
        <Button type="button" onClick={handleRetry}>
          Try again
        </Button>
      </div>
    </main>
  )
}
