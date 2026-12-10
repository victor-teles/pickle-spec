import { studioRunSnapshotSchema } from './run.schemas'
import type { TestRunManifest } from '@pickle-spec/runner'
import { useEffect, useState } from 'react'
import { LedgerLoadingSkeleton } from '../../components/loading-skeletons'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { ResultMark } from '../../components/ui/result-mark'
import type { StudioApi } from '../../lib/studio-api'
import type {
  StudioRunRequest,
  StudioRunSnapshot,
} from '../../server/contracts'
import { ExplorationFindings } from '../explorations/exploration-findings'
import { RunReportMenu } from '../history/run-report-menu'
import type { LiveResultInspection } from './result/live-result-inspection'
import type { ResultInspectionLocation } from './result/result-inspection'
import { EvidenceDetails } from './result/evidence-details'
import { reasonMessage, resultBadgeVariant } from './result/result-presentation'
import { RunPauseControl } from './run-pause-control'
import { RunResults } from './run-results'
import type { SpecificationEditorLink } from './result/why-it-failed'
import { durationLabel, inferenceCountLabel } from './run-format'

type RunDetailProps = {
  api: StudioApi
  runId: string
  location?: ResultInspectionLocation
  live?: LiveResultInspection
  runsBlocked: boolean
  onBack: () => void
  onCancel: (runId: string) => void
  onPause?: (runId: string) => void
  onResume?: (runId: string) => void
  onOpenArtifact: (
    location: ResultInspectionLocation,
    artifactIndex: number,
  ) => void
  onSelectLocation: (location: ResultInspectionLocation) => void
  onRerun: (request: StudioRunRequest) => Promise<void>
  specificationEditor?: (uri: string) => SpecificationEditorLink | undefined
  /** Enables the Findings view of exploration runs. */
  explorations?: RunDetailExplorations
}

export type RunDetailExplorations = {
  existingUris: readonly string[]
  proposalsAvailable: boolean
  onOpenRun: (runId: string) => void
  onAccepted?: (uri: string) => void
}

const explorationRoleLabels = {
  explore: 'Exploration',
  confirm: 'Finding confirmation',
} as const

function useFetchedRunSnapshot(props: RunDetailProps) {
  const [snapshot, setSnapshot] = useState<StudioRunSnapshot>()
  const [error, setError] = useState<string>()
  useEffect((): (() => void) | undefined => {
    if (props.live?.snapshot) return undefined
    let cancelled = false
    setSnapshot(undefined)
    setError(undefined)
    void props
      .api(
        `/api/runs/${encodeURIComponent(props.runId)}`,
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
  }, [props.api, props.live?.snapshot, props.runId])
  return { snapshot, error }
}

export function RunDetail(props: RunDetailProps) {
  const fetched = useFetchedRunSnapshot(props)
  const snapshot = props.live?.snapshot ?? fetched.snapshot

  if (fetched.error) {
    return (
      <RunDetailMessage onBack={props.onBack}>
        <p role="alert" className="text-sm text-destructive">
          {fetched.error}
        </p>
      </RunDetailMessage>
    )
  }
  if (!snapshot?.manifest) {
    return (
      <section className="min-h-0 flex-1 overflow-auto p-4">
        <LedgerLoadingSkeleton label="Opening Test run" />
      </section>
    )
  }
  return (
    <LoadedRunDetail
      {...props}
      manifest={snapshot.manifest}
      snapshot={snapshot}
      selectedLocation={props.location}
    />
  )
}

function RunDetailHeader(
  props: RunDetailProps & {
    manifest: TestRunManifest
    running: boolean
  },
) {
  const displayState = props.running ? 'running' : props.manifest.state
  const rerunDisabled =
    props.runsBlocked ||
    Boolean(props.manifest.exploration) ||
    (props.manifest.state !== 'failed' &&
      props.manifest.state !== 'infrastructure-error')
  function cancelRun() {
    props.onCancel(props.manifest.id)
  }
  function pauseRun() {
    props.onPause?.(props.manifest.id)
  }
  function resumeRun() {
    props.onResume?.(props.manifest.id)
  }
  function rerunFailures() {
    void props.onRerun({ rerunId: props.manifest.id, failures: true })
  }
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
      <div className="min-w-0 space-y-2">
        <Button type="button" variant="ghost" size="sm" onClick={props.onBack}>
          Back to Runs
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="studio-display text-lg sm:text-xl">
            Test run {props.manifest.id}
          </h1>
          <Badge
            variant={
              displayState === 'running'
                ? 'running'
                : resultBadgeVariant(displayState)
            }
          >
            <ResultMark state={displayState} />
            {displayState}
          </Badge>
          {props.manifest.exploration ? (
            <Badge>
              {explorationRoleLabels[props.manifest.exploration.role]}
            </Badge>
          ) : null}
        </div>
        {props.manifest.sourceRunId ? (
          <p className="text-xs text-muted-foreground">
            Rerun of {props.manifest.sourceRunId}
          </p>
        ) : null}
        {props.live?.connection.kind === 'disconnected' ? (
          <p role="status" className="text-sm text-destructive">
            {props.live.connection.message}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {props.running && props.onPause && props.onResume ? (
          <RunPauseControl
            pause={props.live?.pause}
            onPause={pauseRun}
            onResume={resumeRun}
          />
        ) : null}
        {props.running ? (
          <Button type="button" variant="destructive" onClick={cancelRun}>
            Cancel Test run
          </Button>
        ) : (
          <RunReportMenu runId={props.manifest.id} />
        )}
        <Button
          type="button"
          variant="outline"
          disabled={rerunDisabled}
          onClick={rerunFailures}
        >
          Rerun failures
        </Button>
      </div>
    </header>
  )
}

function LoadedRunDetail(
  props: RunDetailProps & {
    manifest: TestRunManifest
    snapshot: StudioRunSnapshot
    selectedLocation?: ResultInspectionLocation
    onSelectLocation: (location: ResultInspectionLocation) => void
  },
) {
  const manifest = props.manifest
  const running = props.live?.phase === 'running'

  return (
    <section className="min-h-0 flex-1 space-y-5 overflow-auto px-3 py-4 sm:px-5">
      <RunDetailHeader {...props} manifest={manifest} running={running} />

      <RunMetadata manifest={manifest} />

      <RunExplorationContext {...props} manifest={manifest} />

      <RunResults {...props} running={running} />
    </section>
  )
}

function RunExplorationContext(
  props: RunDetailProps & { manifest: TestRunManifest },
) {
  const marker = props.manifest.exploration
  const explorations = props.explorations
  if (!marker) return null
  if (marker.role === 'confirm') {
    return (
      <p className="text-sm text-muted-foreground">
        This run checks an unsaved proposal for finding {marker.findingId}. A
        failed Scenario confirms the finding.{' '}
        {marker.runId && explorations ? (
          <Button
            type="button"
            size="sm"
            variant="link"
            className="h-auto p-0"
            onClick={() => explorations.onOpenRun(marker.runId ?? '')}
          >
            Open exploration run {marker.runId}
          </Button>
        ) : null}
      </p>
    )
  }
  if (!explorations) return null
  return (
    <ExplorationFindings
      api={props.api}
      manifest={props.manifest}
      existingUris={explorations.existingUris}
      proposalsAvailable={explorations.proposalsAvailable}
      runsBlocked={props.runsBlocked}
      onConfirm={props.onRerun}
      onOpenRun={explorations.onOpenRun}
      onAccepted={explorations.onAccepted}
    />
  )
}

function RunDetailMessage(props: {
  children: React.ReactNode
  onBack: () => void
}) {
  return (
    <section className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
      {props.children}
      <Button type="button" variant="outline" onClick={props.onBack}>
        Back to Runs
      </Button>
    </section>
  )
}

function RunMetadata(props: { manifest: TestRunManifest }) {
  const values = runMetadataValues(props.manifest)
  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metadata
          label="Started"
          value={new Date(props.manifest.startedAt).toLocaleString()}
        />
        <Metadata label="Duration" value={durationLabel(values.durationMs)} />
        <Metadata
          label="Suite"
          value={props.manifest.suite ?? 'Ad hoc selection'}
        />
        <Metadata
          label="Application revision"
          value={props.manifest.applicationRevision ?? 'Not set'}
          mono
        />
        <Metadata
          label="Targets"
          value={values.profileIds.join(', ') || 'None'}
        />
        <Metadata
          label="Results"
          value={String(props.manifest.results.length)}
        />
      </dl>
      <EvidenceDetails label="Execution details">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Metadata
            label="Execution modes"
            value={values.executionModes.join(', ') || 'Not recorded'}
          />
          <Metadata
            label="Cache outcomes"
            value={values.cacheOutcomes.join(', ') || 'Not recorded'}
          />
          <Metadata
            label="Inferences"
            value={inferenceCountLabel(values.inferenceCount)}
          />
        </dl>
      </EvidenceDetails>
    </div>
  )
}

function runMetadataValues(manifest: TestRunManifest) {
  const durationMs = manifest.finishedAt
    ? Date.parse(manifest.finishedAt) - Date.parse(manifest.startedAt)
    : undefined
  const profileIds = [
    ...new Set(
      manifest.results.map((result) => result.executionTargetProfile.id),
    ),
  ]
  const executionModes = uniqueAttemptValues(manifest, 'executionMode')
  const cacheOutcomes = uniqueAttemptValues(manifest, 'cacheOutcome')
  const inferenceCount = manifest.results.reduce(
    (total, result) => total + (result.attempts.at(-1)?.inferenceCount ?? 0),
    0,
  )
  return {
    cacheOutcomes,
    durationMs,
    executionModes,
    inferenceCount,
    profileIds,
  }
}

function uniqueAttemptValues(
  manifest: TestRunManifest,
  key: 'cacheOutcome' | 'executionMode',
): string[] {
  return [
    ...new Set(
      manifest.results.flatMap((result) =>
        result.attempts.flatMap((attempt) => {
          const value = attempt[key]
          return value ? [value] : []
        }),
      ),
    ),
  ]
}

function Metadata(props: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className={props.mono ? 'break-all font-mono text-xs' : 'text-sm'}>
        {props.value}
      </dd>
    </div>
  )
}
