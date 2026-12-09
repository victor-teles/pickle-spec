import { useId, useState } from 'react'
import { Badge } from '../../../components/ui/badge'
import { Button } from '../../../components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog'
import { toast } from '../../../components/ui/toast'
import type { StudioApi } from '../../../lib/studio-api'
import { visualBaselineAcceptResultSchema } from '../../visual-baselines/visual-baseline.schemas'
import { artifactUrl } from './result-evidence'
import type { ResultInspectionLocation } from './result-inspection'
import { reasonMessage } from './result-presentation'
import {
  type VisualReview,
  visualOutcomeLabel,
  visualReviewSummary,
} from './visual-comparison-review'

type VisualComparisonPanelProps = {
  api: StudioApi
  location: ResultInspectionLocation
  reviews: readonly VisualReview[]
}

type ScreenshotFigureProps = {
  label: string
  path?: string
  emptyText: string
  name: string
}

function ScreenshotFigure(props: ScreenshotFigureProps) {
  return (
    <figure className="min-w-0 space-y-2">
      <figcaption className="text-xs font-medium text-muted-foreground">
        {props.label}
      </figcaption>
      {props.path ? (
        <a
          href={artifactUrl(props.path)}
          target="_blank"
          rel="noreferrer"
          className="block overflow-hidden rounded-lg border border-border bg-muted/20 outline-none focus-visible:border-ring"
        >
          <img
            alt={`${props.label} for the "${props.name}" screenshot`}
            src={artifactUrl(props.path)}
            loading="lazy"
            className="max-h-[24rem] w-full object-contain"
          />
        </a>
      ) : (
        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          {props.emptyText}
        </p>
      )}
    </figure>
  )
}

type AcceptDialogProps = {
  baseline: string
  name: string
  open: boolean
  accepting: boolean
  error?: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

function AcceptBaselineDialog(props: AcceptDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Accept new baseline?</DialogTitle>
          <DialogDescription>
            Studio writes the actual “{props.name}” screenshot from this Test
            run to the project, replacing any current baseline. Later runs
            compare against it. Commit the file to share it.
          </DialogDescription>
        </DialogHeader>
        <p className="font-mono text-xs text-foreground [overflow-wrap:anywhere]">
          {props.baseline}
        </p>
        {props.error ? (
          <p className="text-sm text-destructive" role="alert">
            {props.error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={props.accepting}
            onClick={() => props.onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={props.accepting}
            onClick={props.onConfirm}
          >
            {props.accepting ? 'Accepting…' : 'Accept baseline'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function useAcceptBaseline(
  props: VisualComparisonPanelProps,
  review: VisualReview,
) {
  const [open, setOpen] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [error, setError] = useState<string>()
  async function accept() {
    setAccepting(true)
    setError(undefined)
    try {
      const result = await props.api(
        '/api/visual-baselines/accept',
        visualBaselineAcceptResultSchema,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            runId: props.location.runId,
            specificationUri: props.location.specificationUri,
            scenarioId: props.location.scenarioId,
            examplesRowId: props.location.examplesRowId,
            profileId: props.location.profileId,
            attempt: props.location.attempt,
            stepIndex: review.stepIndex,
            confirmed: true,
          }),
        },
      )
      setAccepted(true)
      setOpen(false)
      toast.add({
        type: 'success',
        title: 'Baseline accepted',
        description: `Wrote ${result.baseline}.`,
      })
    } catch (cause) {
      setError(reasonMessage(cause))
    } finally {
      setAccepting(false)
    }
  }
  return {
    open,
    accepting,
    accepted,
    error,
    accept,
    setOpen: (value: boolean) => {
      if (value) setError(undefined)
      setOpen(value)
    },
  }
}

function VisualReviewCard(
  props: VisualComparisonPanelProps & { review: VisualReview },
) {
  const titleId = useId()
  const { review } = props
  const { visual } = review
  const state = useAcceptBaseline(props, review)
  return (
    <Card
      size="sm"
      role="region"
      className="@container/visual"
      aria-labelledby={titleId}
    >
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle id={titleId} role="heading" aria-level={4}>
            “{visual.name}” screenshot
          </CardTitle>
          <Badge variant="failed">{visualOutcomeLabel(visual.outcome)}</Badge>
        </div>
        <CardDescription>{visualReviewSummary(visual)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid min-w-0 gap-3 @2xl/visual:grid-cols-3">
          <ScreenshotFigure
            label="Baseline"
            name={visual.name}
            path={review.images.expected}
            emptyText="No baseline recorded."
          />
          <ScreenshotFigure
            label="Actual"
            name={visual.name}
            path={review.images.actual}
            emptyText="The actual screenshot was not kept with this Test run."
          />
          <ScreenshotFigure
            label="Difference"
            name={visual.name}
            path={review.images.diff}
            emptyText="No pixel difference image for this outcome."
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <p className="min-w-0 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
            Step {review.stepIndex + 1} · {visual.baseline}
          </p>
          {state.accepted ? (
            <p role="status" className="text-sm text-foreground">
              Baseline accepted. The next run compares against it.
            </p>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={!review.images.actual}
              onClick={() => state.setOpen(true)}
            >
              Accept new baseline
            </Button>
          )}
        </div>
      </CardContent>
      <AcceptBaselineDialog
        baseline={visual.baseline}
        name={visual.name}
        open={state.open}
        accepting={state.accepting}
        error={state.error}
        onOpenChange={state.setOpen}
        onConfirm={() => void state.accept()}
      />
    </Card>
  )
}

/** Visual comparison steps whose new screenshot needs a review. */
export function VisualComparisonPanel(props: VisualComparisonPanelProps) {
  if (props.reviews.length === 0) return null
  return (
    <div className="mb-4 space-y-3">
      {props.reviews.map((review) => (
        <VisualReviewCard key={review.stepIndex} {...props} review={review} />
      ))}
    </div>
  )
}
