import { studioRunSnapshotSchema } from '../run.schemas'
import {
  isResultInspectorTab,
  type ResultInspectionLocation,
  type ResultInspectorTab,
} from './result-inspection'
import type { TestResultState } from '@pickle-spec/runner'
import { useEffect, useState } from 'react'
import { LedgerLoadingSkeleton } from '../../../components/loading-skeletons'
import { Badge } from '../../../components/ui/badge'
import { Button } from '../../../components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card'
import { ResultMark } from '../../../components/ui/result-mark'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../components/ui/tabs'
import type { StudioApi } from '../../../lib/studio-api'
import { cn } from '../../../lib/utils'
import type { StudioRunSnapshot } from '../../../server/contracts'
import { ExecutionPlanPanel } from '../../execution-plans/execution-plan-panel'
import { GlossaryPopover } from '../../glossary/glossary-term'
import type { StudioLiveViewport } from '../live-viewport'
import {
  type FocusedAttemptProjection,
  focusedAttemptProjection,
} from './focused-attempt'

import type { LiveConnectionStatus } from './live-result-inspection'
import type { artifactsFor } from './result-evidence'
import {
  ResultArtifact,
  ResultArtifacts,
  ResultDiagnostics,
  ResultOverview,
} from './result-evidence-panels'
import { ResultEvidenceTimeline } from './result-evidence-timeline'
import { projectReplayDivergenceExplanation } from './replay-divergence'
import { ReplayDivergenceExplainer } from './replay-divergence-explainer'
import { failedStepOf, failureSummary } from './failure-summary'
import { SessionContextLine } from './session-context'
import { type SpecificationEditorLink, WhyItFailed } from './why-it-failed'

import { reasonMessage, resultBadgeVariant } from './result-presentation'
import { VisualComparisonPanel } from './visual-comparison-panel'
import { visualReviewsFor } from './visual-comparison-review'

type ResultInspectorProps = {
  api: StudioApi
  artifactIndex?: number
  location: ResultInspectionLocation
  onBack?: () => void
  onBackToResult?: () => void
  onOpenArtifact?: (artifactIndex: number) => void
  onTabChange: (tab: ResultInspectorTab) => void
  /** Opens another result, such as the setup Scenario of a reused session. */
  onSelectLocation?: (location: ResultInspectionLocation) => void
  snapshot?: StudioRunSnapshot
  liveViewport?: StudioLiveViewport
  connection?: LiveConnectionStatus
  following?: boolean
  followedEntryId?: string
  onResumeFollowing?: () => void
  onPauseFollowing?: () => void
  /** Resolves a Specification URI to its Studio editor link, when the project has it. */
  specificationEditor?: (
    specificationUri: string,
  ) => SpecificationEditorLink | undefined
}

function useFetchedRunSnapshot(props: ResultInspectorProps) {
  const [snapshot, setSnapshot] = useState<StudioRunSnapshot>()
  const [error, setError] = useState<string>()
  useEffect((): (() => void) | undefined => {
    if (props.snapshot) return undefined
    let cancelled = false
    setSnapshot(undefined)
    setError(undefined)
    void props
      .api(
        `/api/runs/${encodeURIComponent(props.location.runId)}`,
        studioRunSnapshotSchema,
      )
      .then(
        (value) => {
          if (!cancelled) setSnapshot(value)
        },
        (cause: unknown) => {
          if (!cancelled) setError(reasonMessage(cause))
        },
      )
    return () => {
      cancelled = true
    }
  }, [props.api, props.location.runId, props.snapshot])
  return { snapshot, error }
}

export function ResultInspector(props: ResultInspectorProps) {
  const fetched = useFetchedRunSnapshot(props)
  const snapshot = props.snapshot ?? fetched.snapshot
  const projection = snapshot
    ? focusedAttemptProjection(snapshot, props.location)
    : undefined

  if (fetched.error) {
    return (
      <div className="p-4">
        <p role="alert" className="text-sm text-destructive">
          {fetched.error}
        </p>
      </div>
    )
  }
  if (!snapshot) {
    return (
      <div className="p-4">
        <LedgerLoadingSkeleton label="Opening Test result" />
      </div>
    )
  }
  if (!projection) {
    return (
      <div className="space-y-3 p-4">
        <p role="alert" className="text-sm text-destructive">
          This Scenario attempt is not available in test run {snapshot.id}.
        </p>
        {props.onBack ? (
          <Button type="button" variant="outline" onClick={props.onBack}>
            Back to run
          </Button>
        ) : null}
      </div>
    )
  }
  return (
    <InspectedResultView
      {...props}
      snapshot={snapshot}
      projection={projection}
    />
  )
}

type InspectedResultViewProps = ResultInspectorProps & {
  snapshot: StudioRunSnapshot
  projection: FocusedAttemptProjection
}

function ResultInspectorHeader(
  props: InspectedResultViewProps & {
    displayState: FocusedAttemptProjection['displayState']
  },
) {
  const { inspected } = props.projection
  const { snapshot } = props
  return (
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
      <div className="min-w-0 space-y-2">
        {props.onBack ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={props.onBack}
          >
            Back to run
          </Button>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 id="result-inspector-title" className="studio-display text-sm">
            {inspected.result.scenario.name} ·{' '}
            {inspected.result.executionTargetProfile.id}
          </h3>
          <Badge
            variant={
              props.displayState === 'running'
                ? 'running'
                : resultBadgeVariant(props.displayState)
            }
          >
            <ResultMark state={props.displayState} />
            {props.displayState}
          </Badge>
        </div>
        <p className="font-mono text-xs text-muted-foreground">
          Test run {snapshot.id} · Attempt {inspected.attempt.attempt}
        </p>
        <SessionContextLine
          snapshot={snapshot}
          result={inspected.result}
          attempt={inspected.attempt}
          onSelectLocation={props.onSelectLocation}
        />
        <ConnectionStatus connection={props.connection} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <GlossaryPopover />
        {props.following === false && props.onResumeFollowing ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={props.onResumeFollowing}
          >
            Resume following
          </Button>
        ) : null}
      </div>
    </header>
  )
}

type ResultInspectorContentProps = InspectedResultViewProps & {
  activeTab: FocusedAttemptProjection['activeTab']
  artifacts: FocusedAttemptProjection['artifacts']
  diagnostics: FocusedAttemptProjection['diagnostics']
  displayState: FocusedAttemptProjection['displayState']
  inProgress: FocusedAttemptProjection['inProgress']
  resultState: FocusedAttemptProjection['resultState']
  timeline: FocusedAttemptProjection['timeline']
}

function ResultTimeline(props: ResultInspectorContentProps) {
  const { inspected } = props.projection
  return (
    <ResultEvidenceTimeline
      entries={props.timeline}
      startedAt={inspected.attempt.startedAt}
      durationMs={inspected.attempt.durationMs}
      state={props.displayState}
      scenarioName={inspected.result.scenario.name}
      resultState={props.resultState}
      follow={props.following}
      followedEntryId={props.followedEntryId}
      onPauseFollowing={props.onPauseFollowing}
    />
  )
}

function ResultInspectorTabs(props: ResultInspectorContentProps) {
  const { inspected } = props.projection
  const failedStep = failedStepOf(inspected.attempt)
  return (
    <Tabs
      value={props.activeTab}
      onValueChange={(value) =>
        isResultInspectorTab(value) && props.onTabChange(value)
      }
    >
      <TabsList
        variant="line"
        aria-label="Test result evidence"
        className="h-auto max-w-full flex-wrap justify-start"
      >
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="timeline">Timeline</TabsTrigger>
        <TabsTrigger value="artifacts">Artifacts</TabsTrigger>
        <TabsTrigger value="diagnostics">Diagnostics</TabsTrigger>
        <TabsTrigger value="plan">Plan</TabsTrigger>
        <TabsTrigger value="viewport">Viewport</TabsTrigger>
      </TabsList>
      <TabsContent value="overview">
        <ResultOverview {...inspected} inProgress={props.inProgress} />
      </TabsContent>
      <TabsContent value="timeline">
        {props.liveViewport?.kind === 'device-frame' ? (
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
            <ResultTimeline {...props} />
            <ResultViewportPanel
              liveViewport={props.liveViewport}
              scenarioName={inspected.result.scenario.name}
              compact
            />
          </div>
        ) : (
          <ResultTimeline {...props} />
        )}
      </TabsContent>
      <TabsContent value="artifacts">
        <ResultArtifacts
          artifacts={props.artifacts}
          availability={inspected.attempt.evidenceAvailability}
          onOpenArtifact={props.onOpenArtifact}
          resultLocation={props.location}
          scenarioName={inspected.result.scenario.name}
          resultState={props.resultState}
        />
      </TabsContent>
      <TabsContent value="diagnostics">
        <ResultDiagnostics
          diagnostics={props.diagnostics}
          availability={inspected.attempt.evidenceAvailability}
          applicationOutputAvailability={
            inspected.attempt.applicationOutputAvailability
          }
        />
      </TabsContent>
      <TabsContent value="plan">
        <ExecutionPlanPanel
          scenarioId={props.location.scenarioId}
          profileId={props.location.profileId}
          focusStep={
            failedStep
              ? {
                  index: failedStep.index,
                  keyword: failedStep.step.keyword,
                  text: failedStep.step.text,
                }
              : undefined
          }
        />
      </TabsContent>
      <TabsContent value="viewport">
        <ResultViewportPanel
          liveViewport={props.liveViewport}
          scenarioName={inspected.result.scenario.name}
        />
      </TabsContent>
    </Tabs>
  )
}

function InspectedResultView(props: InspectedResultViewProps) {
  const { snapshot, projection } = props
  const { inspected } = projection
  if (props.artifactIndex !== undefined) {
    const artifact = projection.artifacts[props.artifactIndex]
    return (
      <ArtifactPage
        artifact={artifact}
        artifactIndex={props.artifactIndex}
        onBack={props.onBackToResult}
        resultState={projection.resultState}
        scenarioName={inspected.result.scenario.name}
        snapshot={snapshot}
      />
    )
  }
  const replayDivergence = projectReplayDivergenceExplanation({
    events: snapshot.events,
    result: inspected.result,
    selectedAttemptNumber: inspected.attempt.attempt,
  })
  const contentProps = {
    ...props,
    ...projection,
  }
  const failure = projection.inProgress
    ? undefined
    : failureSummary(inspected.result, inspected.attempt)
  return (
    <section
      aria-labelledby="result-inspector-title"
      className="min-h-0 flex-1 overflow-auto px-3 py-4 sm:px-5"
    >
      <ResultInspectorHeader {...contentProps} />
      {failure ? (
        <div className="mb-4">
          <WhyItFailed
            summary={failure}
            scenarioName={inspected.result.scenario.name}
            editor={props.specificationEditor?.(
              inspected.result.specification.uri,
            )}
          />
        </div>
      ) : null}
      {replayDivergence ? (
        <ReplayDivergenceExplainer explanation={replayDivergence} />
      ) : null}
      {projection.inProgress ? null : (
        <VisualComparisonPanel
          api={props.api}
          location={props.location}
          reviews={visualReviewsFor(inspected.attempt)}
        />
      )}
      <ResultInspectorTabs {...contentProps} />
    </section>
  )
}

type ArtifactPageProps = {
  artifact: ReturnType<typeof artifactsFor>[number] | undefined
  artifactIndex: number
  onBack?: () => void
  resultState: TestResultState
  scenarioName: string
  snapshot: StudioRunSnapshot
}

function ArtifactPage(props: ArtifactPageProps) {
  if (!props.artifact) {
    return (
      <section className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
        <p role="alert" className="text-sm text-destructive">
          Test artifact {props.artifactIndex} is not available in test run{' '}
          {props.snapshot.id}.
        </p>
        {props.onBack ? (
          <Button type="button" variant="outline" onClick={props.onBack}>
            Back to Test result
          </Button>
        ) : null}
      </section>
    )
  }
  return (
    <section
      aria-labelledby="artifact-page-title"
      className="min-h-0 flex-1 space-y-4 overflow-auto px-3 py-4 sm:px-5"
    >
      <header className="space-y-2 border-b border-border pb-4">
        {props.onBack ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={props.onBack}
          >
            Back to Test result
          </Button>
        ) : null}
        <h3 id="artifact-page-title" className="studio-display text-sm">
          {props.artifact.artifact.kind} · {props.scenarioName}
        </h3>
        <p className="font-mono text-xs text-muted-foreground">
          Test run {props.snapshot.id} · Artifact {props.artifactIndex}
        </p>
      </header>
      <ResultArtifact
        evidence={props.artifact}
        resultState={props.resultState}
        scenarioName={props.scenarioName}
      />
    </section>
  )
}

function ConnectionStatus(props: { connection?: LiveConnectionStatus }) {
  if (props.connection?.kind === 'disconnected') {
    return (
      <p role="alert" className="text-sm text-destructive">
        Disconnected from the live event stream. {props.connection.message}{' '}
        Evidence received so far is still shown.
      </p>
    )
  }
  if (props.connection?.kind === 'event-loss') {
    return (
      <p role="alert" className="text-sm text-destructive">
        Run events after sequence {props.connection.lastReceivedSequence} were
        not received before sequence {props.connection.receivedSequence}. Later
        evidence is still shown.
      </p>
    )
  }
  return null
}

export function ResultViewportPanel(props: {
  liveViewport?: StudioLiveViewport
  scenarioName: string
  compact?: boolean
}) {
  if (!props.liveViewport) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Live viewport</CardTitle>
          <CardDescription>
            No live viewport is currently available for this Scenario attempt.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }
  if (props.liveViewport.kind === 'browserbase') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Live viewport</CardTitle>
          <CardDescription>
            Streaming the remote Browserbase session for {props.scenarioName}.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ResultViewportSurface
            liveViewport={props.liveViewport}
            scenarioName={props.scenarioName}
            compact={props.compact}
          />
        </CardContent>
      </Card>
    )
  }
  const deviceFrame = props.liveViewport.kind === 'device-frame'
  return (
    <Card>
      <CardHeader>
        <CardTitle>Live viewport</CardTitle>
        <CardDescription>
          Latest {deviceFrame ? 'device' : 'browser'} frame streamed for{' '}
          {props.scenarioName}.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ResultViewportSurface
          liveViewport={props.liveViewport}
          scenarioName={props.scenarioName}
          compact={props.compact}
        />
      </CardContent>
    </Card>
  )
}

type ResultViewportSurfaceProps = {
  liveViewport: StudioLiveViewport
  scenarioName: string
  compact?: boolean
  size?: 'default' | 'workbench'
}

export function ResultViewportSurface(props: ResultViewportSurfaceProps) {
  if (props.liveViewport.kind === 'browserbase') {
    return (
      <div
        className={cn(
          'overflow-hidden border border-border bg-muted',
          props.size === 'workbench'
            ? 'h-full min-h-72 rounded-lg'
            : 'rounded-xl',
        )}
      >
        <iframe
          title={`Browserbase live session for ${props.scenarioName}`}
          src={props.liveViewport.url}
          sandbox="allow-same-origin allow-scripts"
          allow="clipboard-read; clipboard-write"
          className={cn(
            'w-full bg-background',
            props.size === 'workbench' ? 'h-full min-h-72' : 'h-[640px]',
          )}
        />
      </div>
    )
  }
  const deviceFrame = props.liveViewport.kind === 'device-frame'
  return (
    <div
      className={cn(
        'flex overflow-hidden border border-border bg-muted',
        props.size === 'workbench'
          ? 'h-full min-h-72 items-center justify-center rounded-lg'
          : 'rounded-xl',
      )}
    >
      <img
        alt={`Live ${deviceFrame ? 'device' : 'browser'} viewport for ${props.scenarioName}`}
        src={`data:${props.liveViewport.mimeType};base64,${props.liveViewport.data}`}
        className={cn(
          props.compact ? 'max-h-[36rem] w-full object-contain' : 'w-full',
          props.size === 'workbench' && 'h-full max-h-none object-contain',
        )}
      />
    </div>
  )
}
