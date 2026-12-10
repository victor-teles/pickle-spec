import { type MouseEvent, type ReactNode, useId } from 'react'
import { ButtonLink } from '../../../components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card'
import { failureHeadline } from '../../glossary/display-glossary'
import { GlossaryPopover, GlossaryTerm } from '../../glossary/glossary-term'
import { ArtifactViewer } from './artifact-viewer'
import {
  type FailureSummary,
  retryLabel,
  sourceLocationLabel,
} from './failure-summary'

export type SpecificationEditorLink = {
  href: string
  /** Client-side navigation for plain clicks; modified clicks follow the href. */
  onOpen?: () => void
}

type WhyItFailedProps = {
  summary: FailureSummary
  scenarioName: string
  /** Opens the Specification in the Studio editor, when the project has it. */
  editor?: SpecificationEditorLink
  /** Shows the glossary popover; omit when the surrounding view already does. */
  showGlossary?: boolean
  /** Hide the screenshot when the surrounding view already shows the frame. */
  showScreenshot?: boolean
}

export function WhyItFailed(props: WhyItFailedProps) {
  const titleId = useId()
  const { summary } = props
  return (
    <Card
      size="sm"
      role="region"
      aria-labelledby={titleId}
      className="@container/why min-w-0 border-destructive/30"
    >
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <CardTitle id={titleId} role="heading" aria-level={4}>
            {summary.state === 'infrastructure-error' ? (
              <GlossaryTerm id="infrastructure-error">
                {failureHeadline(summary.state)}
              </GlossaryTerm>
            ) : (
              failureHeadline(summary.state)
            )}
          </CardTitle>
          {props.showGlossary ? <GlossaryPopover /> : null}
        </div>
      </CardHeader>
      <CardContent>
        <div
          className={
            props.showScreenshot === false
              ? 'min-w-0'
              : 'grid min-w-0 gap-4 @xl/why:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)]'
          }
        >
          <dl className="grid min-w-0 content-start gap-3 text-sm">
            <WhyItem label="Failed step">
              {summary.failedStep ? (
                <span className="font-mono text-xs [overflow-wrap:anywhere]">
                  Step {summary.failedStep.index + 1} ·{' '}
                  {summary.failedStep.text}
                </span>
              ) : (
                <span className="text-muted-foreground">
                  No step recorded a failure for this attempt.
                </span>
              )}
            </WhyItem>
            <WhyItem
              label={
                summary.message?.origin === 'attempt'
                  ? 'Attempt message'
                  : 'Step message'
              }
            >
              {summary.message ? (
                <span className="whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                  {summary.message.text}
                </span>
              ) : (
                <span className="text-muted-foreground">Not recorded</span>
              )}
            </WhyItem>
            {summary.replayStop ? (
              <WhyItem label="Replay stopped">
                <span className="[overflow-wrap:anywhere]">
                  {summary.replayStop}
                </span>
              </WhyItem>
            ) : null}
            <WhyItem label="Expected outcome">
              {summary.expectedOutcome ? (
                <span className="whitespace-pre-line [overflow-wrap:anywhere]">
                  {summary.expectedOutcome}
                </span>
              ) : (
                <span className="text-muted-foreground">
                  Not recorded for this step
                </span>
              )}
            </WhyItem>
            <WhyItem label="Source">
              <SourceLocation summary={summary} editor={props.editor} />
            </WhyItem>
            <WhyItem label="Attempts">{retryLabel(summary)}</WhyItem>
          </dl>
          {props.showScreenshot === false ? null : (
            <div className="min-w-0">
              {summary.screenshot ? (
                <ArtifactViewer
                  artifact={summary.screenshot.artifact}
                  resultState={summary.state}
                  scenarioName={props.scenarioName}
                  stepText={summary.screenshot.stepText}
                />
              ) : (
                <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                  No screenshot was retained for this attempt.
                </p>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function WhyItem(props: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1">
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0">{props.children}</dd>
    </div>
  )
}

function SourceLocation(props: {
  summary: FailureSummary
  editor?: SpecificationEditorLink
}) {
  const source = props.summary.failedStep?.source
  if (!source) {
    return <span className="text-muted-foreground">Not recorded</span>
  }
  const label = sourceLocationLabel(source)
  const editor = props.editor
  function handleOpen(event: MouseEvent<HTMLAnchorElement>) {
    if (
      !editor?.onOpen ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    event.preventDefault()
    editor.onOpen()
  }
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="font-mono text-xs [overflow-wrap:anywhere]">
        {label}
      </span>
      {editor ? (
        <ButtonLink
          variant="outline"
          size="xs"
          href={editor.href}
          onClick={handleOpen}
          aria-label={`Open in editor: ${source.uri}`}
        >
          Open in editor
        </ButtonLink>
      ) : null}
    </span>
  )
}
