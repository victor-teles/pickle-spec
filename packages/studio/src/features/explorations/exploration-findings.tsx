import type { ExplorationFinding, TestRunManifest } from '@pickle-spec/runner'
import { useEffect, useState } from 'react'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import type { StudioApi } from '../../lib/studio-api'
import type { StudioRunRequest } from '../../server/contracts'
import { artifactUrl } from '../runs/result/result-evidence'
import type { StudioExploration } from './exploration.contracts'
import {
  findingConfirmation,
  findingScreenshotPath,
  findingStatusView,
  stopReasonLabel,
} from './exploration-model'
import { studioExplorationSchema } from './exploration.schemas'
import { FindingProposalDialog } from './finding-proposal-dialog'

export type ExplorationFindingsProps = {
  api: StudioApi
  manifest: TestRunManifest
  existingUris: readonly string[]
  proposalsAvailable: boolean
  runsBlocked: boolean
  /** Starts a finding confirmation run and opens it. */
  onConfirm: (request: StudioRunRequest) => Promise<void>
  onOpenRun: (runId: string) => void
  onAccepted?: (uri: string) => void
  /** Preloaded findings; skips the request. Used by tests. */
  exploration?: StudioExploration
}

function useExploration(props: ExplorationFindingsProps) {
  const [exploration, setExploration] = useState(props.exploration)
  const [error, setError] = useState<string>()
  const finished = Boolean(props.manifest.finishedAt)
  useEffect((): (() => void) | undefined => {
    if (props.exploration || !finished) return undefined
    let cancelled = false
    void props
      .api(
        `/api/explorations/${encodeURIComponent(props.manifest.id)}`,
        studioExplorationSchema,
      )
      .then(
        (value) => {
          if (!cancelled) setExploration(value)
        },
        (cause: unknown) => {
          if (!cancelled) setError(String(cause))
        },
      )
    return () => {
      cancelled = true
    }
  }, [props.api, props.exploration, props.manifest.id, finished])
  return { exploration, error }
}

export function ExplorationFindings(props: ExplorationFindingsProps) {
  const { exploration, error } = useExploration(props)
  return (
    <section
      aria-labelledby="exploration-findings-title"
      className="space-y-3 rounded-xl border border-border bg-card p-4"
    >
      <header className="space-y-1">
        <h2 id="exploration-findings-title" className="studio-display text-sm">
          Findings
        </h2>
        <p className="text-xs text-muted-foreground">
          The explorer reports what looked wrong. A finding is unconfirmed until
          a proposed Scenario fails on the current app. Nothing is written to
          the project without your review.
        </p>
      </header>
      <ExplorationFindingsBody
        {...props}
        exploration={exploration}
        error={error}
      />
    </section>
  )
}

function ExplorationFindingsBody(
  props: ExplorationFindingsProps & { error?: string },
) {
  if (props.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {props.error}
      </p>
    )
  }
  if (!props.manifest.finishedAt) {
    return (
      <p className="text-sm text-muted-foreground">
        Findings appear when the exploration finishes.
      </p>
    )
  }
  const exploration = props.exploration
  if (!exploration) {
    return <p className="text-sm text-muted-foreground">Loading findings</p>
  }
  return (
    <div className="space-y-3">
      <ExplorationSummary exploration={exploration} />
      {exploration.record.findings.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          The explorer reported no findings.
        </p>
      ) : (
        <ol aria-label="Exploration findings" className="space-y-3">
          {exploration.record.findings.map((finding) => (
            <FindingItem
              key={finding.id}
              {...props}
              exploration={exploration}
              finding={finding}
            />
          ))}
        </ol>
      )}
    </div>
  )
}

function ExplorationSummary(props: { exploration: StudioExploration }) {
  const record = props.exploration.record
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
      <div className="min-w-0 space-y-1">
        <dt className="text-xs text-muted-foreground">Goal</dt>
        <dd>{record.goal ?? 'Open exploration'}</dd>
      </div>
      <div className="min-w-0 space-y-1">
        <dt className="text-xs text-muted-foreground">Application</dt>
        <dd className="break-all font-mono text-xs">{record.baseUrl}</dd>
      </div>
      <div className="min-w-0 space-y-1">
        <dt className="text-xs text-muted-foreground">Stopped</dt>
        <dd>{stopReasonLabel(record.stopReason)}</dd>
      </div>
    </dl>
  )
}

function FindingItem(
  props: ExplorationFindingsProps & {
    exploration: StudioExploration
    finding: ExplorationFinding
  },
) {
  const [proposing, setProposing] = useState(false)
  const { finding } = props
  const confirmation = findingConfirmation(props.exploration, finding.id)
  const status = findingStatusView(confirmation)
  const screenshot = findingScreenshotPath(props.manifest, finding)
  return (
    <li className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={finding.severity === 'critical' ? 'failed' : 'default'}
            >
              {finding.severity}
            </Badge>
            <Badge variant={status.variant}>{status.label}</Badge>
            <span className="font-mono text-xs text-muted-foreground">
              {finding.id}
            </span>
          </div>
          <h3 className="text-sm font-medium text-foreground">
            {finding.title}
          </h3>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!props.proposalsAvailable}
          onClick={() => setProposing(true)}
        >
          Propose Specification
        </Button>
      </div>
      <FindingDetails finding={finding} screenshot={screenshot} />
      <p className="text-xs text-muted-foreground">
        {status.description}
        {props.proposalsAvailable
          ? null
          : ' AI assistance is not configured, so Studio cannot propose a Specification.'}
      </p>
      {confirmation ? (
        <Button
          type="button"
          size="sm"
          variant="link"
          className="h-auto p-0 text-xs"
          onClick={() => props.onOpenRun(confirmation.runId)}
        >
          Open confirmation run {confirmation.runId}
        </Button>
      ) : null}
      <FindingProposalDialog
        api={props.api}
        runId={props.exploration.runId}
        finding={finding}
        existingUris={props.existingUris}
        runsBlocked={props.runsBlocked}
        open={proposing}
        onOpenChange={setProposing}
        onConfirm={props.onConfirm}
        onAccepted={props.onAccepted}
      />
    </li>
  )
}

function FindingDetails(props: {
  finding: ExplorationFinding
  screenshot?: string
}) {
  const { finding } = props
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <dt className="text-xs text-muted-foreground">Expected</dt>
          <dd>{finding.expected}</dd>
        </div>
        <div className="min-w-0 space-y-1">
          <dt className="text-xs text-muted-foreground">Actual</dt>
          <dd>{finding.actual}</dd>
        </div>
      </dl>
      {finding.stepsToReproduce.length > 0 ? (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">Steps to reproduce</p>
          <ol className="list-decimal space-y-0.5 pl-5">
            {finding.stepsToReproduce.map((step, index) => (
              <li key={`${index}-${step}`}>{step}</li>
            ))}
          </ol>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {finding.url ? (
          <span className="break-all font-mono text-muted-foreground">
            {finding.url}
          </span>
        ) : null}
        {props.screenshot ? (
          <a
            className="text-foreground underline underline-offset-2"
            href={artifactUrl(props.screenshot)}
            target="_blank"
            rel="noreferrer"
          >
            Screenshot at step {finding.stepIndex + 1}
          </a>
        ) : null}
      </div>
    </div>
  )
}
