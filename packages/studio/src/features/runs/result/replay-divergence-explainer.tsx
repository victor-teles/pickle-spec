import { useId } from 'react'
import { Badge } from '../../../components/ui/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card'
import {
  cacheWriteLabel,
  displayGlossary,
  replayDivergenceHeadline,
  replayStopReasonLabel,
} from '../../glossary/display-glossary'
import { GlossaryTerm } from '../../glossary/glossary-term'
import type { ReplayDivergenceExplanation } from './replay-divergence'

type ReplayDivergenceExplainerProps = {
  explanation: ReplayDivergenceExplanation
}

function stepCountLabel(stepCount: number): string {
  if (stepCount === 0) return 'No steps replayed'
  return `${stepCount} ${stepCount === 1 ? 'step' : 'steps'} replayed and sealed`
}

function StageLabel(props: {
  number: number
  id: 'divergence' | 'sealed-prefix' | 'adaptive-fallback'
}) {
  return (
    <p className="text-xs font-medium text-foreground">
      <GlossaryTerm id={props.id}>
        {props.number} · {displayGlossary[props.id].label}
      </GlossaryTerm>
    </p>
  )
}

export function ReplayDivergenceExplainer(
  props: ReplayDivergenceExplainerProps,
) {
  const titleId = useId()
  const { divergence, sealedPrefix, fallback } = props.explanation
  const prefixDetail = sealedPrefix.boundaryStepText
    ? `Through ${sealedPrefix.boundaryStepText}`
    : 'Replay diverged at the first Scenario step.'
  const fallbackTitle =
    fallback.kind === 'continued-same-attempt'
      ? `Continued in attempt ${fallback.attempt}`
      : `Restarted as attempt ${fallback.attempt}`
  const fallbackDetail =
    fallback.kind === 'continued-same-attempt'
      ? 'Adaptive continued from the divergence step without restarting the Scenario.'
      : 'Adaptive restarted the Scenario after the Replay attempt ended.'

  return (
    <Card
      size="sm"
      role="region"
      className="@container/replay mb-4"
      aria-labelledby={titleId}
    >
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle id={titleId} role="heading" aria-level={4}>
            {replayDivergenceHeadline(divergence.stepIndex + 1, fallback.kind)}
          </CardTitle>
          <Badge>Adaptive fallback</Badge>
        </div>
        <CardDescription>
          Replay stopped matching the application at this step, so model
          inference ran from there. This result counts as Adaptive, not Replay.
        </CardDescription>
        {props.explanation.reason ? (
          <p className="text-xs text-foreground">
            Reason: {replayStopReasonLabel(props.explanation.reason)}{' '}
            <span className="font-mono text-muted-foreground">
              ({props.explanation.reason})
            </span>
          </p>
        ) : null}
      </CardHeader>
      <CardContent>
        <ol className="grid min-w-0 gap-4 @2xl/replay:grid-cols-3">
          <li className="min-w-0 space-y-2 border-t border-border pt-3">
            <StageLabel number={1} id="divergence" />
            <p className="font-mono text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]">
              {divergence.stepText}
            </p>
            <p className="text-xs text-muted-foreground">
              Scenario step {divergence.stepIndex + 1} · Replay attempt{' '}
              {divergence.attempt}
            </p>
          </li>
          <li className="min-w-0 space-y-2 border-t border-border pt-3">
            <StageLabel number={2} id="sealed-prefix" />
            <p className="text-sm font-medium text-foreground">
              {stepCountLabel(sealedPrefix.stepCount)}
            </p>
            <p className="font-mono text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              {prefixDetail}
            </p>
          </li>
          <li className="min-w-0 space-y-2 border-t border-border pt-3">
            <StageLabel number={3} id="adaptive-fallback" />
            <p className="text-sm font-medium text-foreground">
              {fallbackTitle}
            </p>
            <p className="text-xs text-muted-foreground">{fallbackDetail}</p>
          </li>
        </ol>
        <CachedPathReview explanation={props.explanation} />
      </CardContent>
    </Card>
  )
}

/**
 * What happened to the cached path. A passing repair is never written on
 * its own: it waits for review, and a failing one keeps the cached path, so
 * an application regression is never healed into the cache.
 */
function CachedPathReview(props: { explanation: ReplayDivergenceExplanation }) {
  const { cacheWrite, repair } = props.explanation
  if (cacheWrite === 'kept') {
    return (
      <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
        <GlossaryTerm id="cache-write">
          {cacheWriteLabel(cacheWrite)}
        </GlossaryTerm>
        : Adaptive did not pass, so the cached path was not changed.
      </p>
    )
  }
  if (cacheWrite !== 'unconfirmed') return null
  return (
    <section
      aria-label="Repair awaiting review"
      className="mt-4 space-y-2 border-t border-border pt-3"
    >
      <p className="text-xs font-medium text-foreground">
        <GlossaryTerm id="cache-write">
          {cacheWriteLabel(cacheWrite)}
        </GlossaryTerm>
      </p>
      <p className="text-xs text-muted-foreground">
        The cached path was not replaced. If the change is expected, accept the
        repair with{' '}
        <code className="font-mono">pickle run --refresh-cache</code> or by
        editing the Plan; until then, Replay stops at the same step.
      </p>
      {repair && repair.steps.length > 0 ? (
        <ul className="grid min-w-0 gap-2">
          {repair.steps.map((step) => (
            <li
              key={step.index}
              className="min-w-0 font-mono text-xs leading-relaxed [overflow-wrap:anywhere]"
            >
              <p className="text-foreground">Step {step.index + 1}</p>
              {step.cached.map((operation) => (
                <p
                  key={`cached-${operation}`}
                  className="text-muted-foreground"
                >
                  − {operation}
                </p>
              ))}
              {step.repaired.map((operation) => (
                <p key={`repaired-${operation}`} className="text-foreground">
                  + {operation}
                </p>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
