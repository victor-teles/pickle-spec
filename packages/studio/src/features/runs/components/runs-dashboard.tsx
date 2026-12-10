import { useState } from 'react'
import { LedgerLoadingSkeleton } from '../../../components/loading-skeletons'
import type { StudioApi } from '../../../lib/studio-api'
import type {
  StudioProject,
  StudioRunRequest,
  StudioRunsIndex,
} from '../../../server/contracts'
import { ExplorationStartDialog } from '../../explorations/exploration-start-dialog'
import { SuiteHealthSection } from '../../health/suite-health-section'
import { suiteHealthScenarioLink } from '../../health/suite-health-links'
import type { StudioRoute } from '../../studio/studio-route'
import { useRunsDashboard } from '../hooks/use-runs-dashboard'
import type { LiveResultInspection } from '../result/live-result-inspection'
import { RunComparison } from '../run-comparison'
import { RunStorage } from '../run-storage'
import { ActiveRuns } from './active-runs'
import { RunHistory } from './run-history'
import { RunsHeader } from './runs-header'

type RunsDashboardProps = {
  api: StudioApi
  index?: StudioRunsIndex
  inspections: ReadonlyMap<string, LiveResultInspection>
  project: StudioProject
  route: Extract<StudioRoute, { kind: 'runs' }>
  runsBlocked: boolean
  onCancel: (runId: string) => void
  onNavigate: (route: StudioRoute, replace?: boolean) => void
  onRerun: (request: StudioRunRequest) => Promise<string | undefined>
  reloadIndex: () => Promise<StudioRunsIndex>
}

export function RunsDashboard(props: RunsDashboardProps) {
  const dashboard = useRunsDashboard(props)
  const [exploring, setExploring] = useState(false)
  if (!props.index) return <RunsLoading />
  const canExplore = (props.project.webProfiles?.length ?? 0) > 0
  return (
    <section
      aria-labelledby="runs-title"
      className="min-h-0 flex-1 space-y-5 overflow-auto px-3 py-4 sm:px-5"
    >
      <RunsHeader
        selectedRunCount={dashboard.selectedRunIds.length}
        onCompareSelected={dashboard.compareSelected}
        onImportArchive={dashboard.importArchive}
        onExplore={canExplore ? () => setExploring(true) : undefined}
      />
      <ExplorationStartDialog
        api={props.api}
        project={props.project}
        runsBlocked={props.runsBlocked}
        open={exploring}
        onOpenChange={setExploring}
        onStarted={async (runId) => {
          await props.reloadIndex()
          props.onNavigate({ kind: 'run', runId })
        }}
      />
      <ActiveRuns
        runIds={dashboard.visibleActiveRunIds}
        inspections={props.inspections}
        onCancel={props.onCancel}
        onOpen={(runId) => props.onNavigate({ kind: 'run', runId })}
      />
      <SuiteHealthSection
        api={props.api}
        runsIndex={props.index}
        options={dashboard.filterOptions}
        scenarioLink={(scenario) =>
          suiteHealthScenarioLink(props.project, scenario, props.onNavigate)
        }
        onOpenRun={(runId) => props.onNavigate({ kind: 'run', runId })}
      />
      <RunHistory
        {...dashboard}
        index={props.index}
        runsBlocked={props.runsBlocked}
        onRerun={props.onRerun}
      />
      {dashboard.comparison ? (
        <RunComparison comparison={dashboard.comparison} />
      ) : null}
      <RunStorage
        index={props.index}
        onDeleteEligible={dashboard.deleteEligible}
      />
    </section>
  )
}

function RunsLoading() {
  return (
    <section className="min-h-0 flex-1 overflow-auto p-4">
      <LedgerLoadingSkeleton label="Loading Runs" />
    </section>
  )
}
