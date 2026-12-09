import type { TestRunManifest } from '@pickle-spec/runner'
import {
  type FocusEvent,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { ResultMark } from '../../components/ui/result-mark'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table'
import { useVirtualWindow } from '../../hooks/use-virtual-window'
import type { StudioApi } from '../../lib/studio-api'
import type {
  StudioRunRequest,
  StudioRunSnapshot,
} from '../../server/contracts'
import { cacheOutcomeLabel } from '../glossary/display-glossary'
import { GlossaryTerm } from '../glossary/glossary-term'
import { defaultRunAttemptLocation } from './result/live-result-follow'
import {
  type LiveResultInspection,
  liveViewportFor,
} from './result/live-result-inspection'
import { locationFromResult } from './result/live-result-projection'
import { findInspectedResult } from './result/result-evidence'
import type { ResultInspectionLocation } from './result/result-inspection'
import { ResultInspector } from './result/result-inspector'
import { resultBadgeVariant } from './result/result-presentation'
import { sessionRowLabel } from './result/session-presentation'
import type { SpecificationEditorLink } from './result/why-it-failed'
import { durationLabel } from './run-format'
import {
  type RunResultRow,
  runResultKey,
  runResultRows,
} from './run-results-model'
import { VirtualTableSpacer } from './virtual-table-spacer'

const resultRowHeight = 44

type RunResultsProps = {
  api: StudioApi
  runId: string
  manifest: TestRunManifest
  snapshot: StudioRunSnapshot
  selectedLocation?: ResultInspectionLocation
  live?: LiveResultInspection
  running: boolean
  runsBlocked: boolean
  specificationEditor?: (uri: string) => SpecificationEditorLink | undefined
  onOpenArtifact: (
    location: ResultInspectionLocation,
    artifactIndex: number,
  ) => void
  onRerun: (request: StudioRunRequest) => Promise<void>
  onSelectLocation: (location: ResultInspectionLocation) => void
}

export function RunResults(props: RunResultsProps) {
  const rows = useMemo(() => runResultRows(props.manifest), [props.manifest])
  const selectedLocation = selectedResultLocation(
    props.snapshot,
    props.selectedLocation,
  )
  const selectedKey = selectedLocation
    ? runResultKey(selectedLocation)
    : undefined
  const selected = rows.find((row) => row.key === selectedKey)
  return (
    <section className="space-y-4" aria-labelledby="run-results-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 id="run-results-title" className="studio-display text-sm">
            Test results
          </h2>
          <span className="text-xs text-muted-foreground">
            {rows.length} {rows.length === 1 ? 'attempt' : 'attempts'} ·
            failures first
          </span>
        </div>
        {selected ? (
          <RerunSelectedResult
            row={selected}
            runId={props.runId}
            runsBlocked={props.runsBlocked}
            onRerun={props.onRerun}
          />
        ) : null}
      </div>
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
          {props.running
            ? 'Waiting for the first Scenario to start.'
            : 'This Test run has no results.'}
        </div>
      ) : (
        <>
          <RunResultsTable
            rows={rows}
            runId={props.runId}
            selectedKey={selectedKey}
            onSelectLocation={props.onSelectLocation}
          />
          {selectedLocation ? (
            <ResultInspector
              api={props.api}
              location={selectedLocation}
              snapshot={props.snapshot}
              connection={props.live?.connection}
              liveViewport={
                props.live
                  ? liveViewportFor(props.live, selectedLocation)
                  : undefined
              }
              specificationEditor={props.specificationEditor}
              onOpenArtifact={(artifactIndex) =>
                props.onOpenArtifact(selectedLocation, artifactIndex)
              }
              onTabChange={(tab) =>
                props.onSelectLocation({ ...selectedLocation, tab })
              }
              onSelectLocation={props.onSelectLocation}
            />
          ) : null}
        </>
      )}
    </section>
  )
}

function RerunSelectedResult(props: {
  row: RunResultRow
  runId: string
  runsBlocked: boolean
  onRerun: (request: StudioRunRequest) => Promise<void>
}) {
  const { result } = props.row
  function rerunSelectedResult() {
    void props.onRerun({
      rerunId: props.runId,
      scenarioId: result.scenario.id,
      scenarioName: result.scenario.id ? undefined : result.scenario.name,
      profiles: [result.executionTargetProfile.id],
    })
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={props.runsBlocked}
      onClick={rerunSelectedResult}
    >
      Rerun selected result
    </Button>
  )
}

/**
 * Keeps keyboard focus on the same result while live updates reorder rows.
 * Moving a focused row detaches its button and drops focus to the body;
 * this restores focus by row key. Focus that the user moves elsewhere,
 * including clicks on blank page areas, is never pulled back.
 */
function useStableRowFocus(
  containerRef: RefObject<HTMLElement | null>,
  rows: readonly RunResultRow[],
) {
  const focusedKey = useRef<string | null>(null)
  useLayoutEffect(() => {
    const key = focusedKey.current
    const container = containerRef.current
    if (!key || !container) return
    const active = document.activeElement
    if (active && active !== document.body) return
    const target = [
      ...container.querySelectorAll<HTMLElement>('[data-result-key]'),
    ].find((element) => element.dataset.resultKey === key)
    target?.focus({ preventScroll: true })
  }, [rows, containerRef])
  const onFocus = (key: string) => {
    focusedKey.current = key
  }
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node && containerRef.current?.contains(next)) return
    if (event.currentTarget.isConnected) focusedKey.current = null
  }
  return { onFocus, onBlur }
}

function RunResultsTable(props: {
  rows: readonly RunResultRow[]
  runId: string
  selectedKey?: string
  onSelectLocation: (location: ResultInspectionLocation) => void
}) {
  const resultWindow = useVirtualWindow<HTMLDivElement>({
    count: props.rows.length,
    itemSize: resultRowHeight,
  })
  const focus = useStableRowFocus(resultWindow.scrollRef, props.rows)
  const visibleRows = props.rows.slice(resultWindow.start, resultWindow.end)
  return (
    <section
      ref={resultWindow.containerRef}
      aria-label="Scrollable Test results"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users must be able to scroll a virtualized region
      tabIndex={0}
      className="max-h-[22rem] overflow-auto rounded-lg border border-border bg-card"
    >
      <Table aria-label="Test results" aria-rowcount={props.rows.length + 1}>
        <TableHeader>
          <TableRow aria-rowindex={1}>
            <TableHead>State</TableHead>
            <TableHead>Scenario</TableHead>
            <TableHead>Target</TableHead>
            <TableHead>Duration</TableHead>
            <TableHead>
              <GlossaryTerm id="cache-outcome">Cache outcome</GlossaryTerm>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <VirtualTableSpacer height={resultWindow.before} colSpan={5} />
          {visibleRows.map((row, index) => (
            <RunResultTableRow
              key={row.key}
              row={row}
              rowIndex={resultWindow.start + index}
              runId={props.runId}
              selected={row.key === props.selectedKey}
              onFocus={focus.onFocus}
              onBlur={focus.onBlur}
              onSelectLocation={props.onSelectLocation}
            />
          ))}
          <VirtualTableSpacer height={resultWindow.after} colSpan={5} />
        </TableBody>
      </Table>
    </section>
  )
}

function RunResultTableRow(props: {
  row: RunResultRow
  rowIndex: number
  runId: string
  selected: boolean
  onFocus: (key: string) => void
  onBlur: (event: FocusEvent<HTMLElement>) => void
  onSelectLocation: (location: ResultInspectionLocation) => void
}) {
  const { result, attempt, state } = props.row
  const scenarioName = result.scenario.name
  const target = result.executionTargetProfile.id
  const sessionLabel = sessionRowLabel(attempt)
  function select() {
    props.onSelectLocation(locationFromResult('', props.runId, result, attempt))
  }
  return (
    <TableRow
      aria-rowindex={props.rowIndex + 2}
      data-state={props.selected ? 'selected' : undefined}
      style={{ height: resultRowHeight }}
    >
      <TableCell>
        <Badge
          variant={state === 'running' ? 'running' : resultBadgeVariant(state)}
        >
          <ResultMark state={state} />
          {state}
        </Badge>
      </TableCell>
      <TableCell className="max-w-[22rem]">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="link"
            aria-pressed={props.selected}
            aria-label={`${scenarioName} · ${target} · Attempt ${attempt.attempt} · ${state}`}
            data-result-key={props.row.key}
            className="h-auto min-w-0 justify-start truncate p-0 text-left text-foreground"
            onFocus={() => props.onFocus(props.row.key)}
            onBlur={props.onBlur}
            onClick={select}
          >
            <span className="truncate">{scenarioName}</span>
          </Button>
          {result.attempts.length > 1 ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              Attempt {attempt.attempt}
            </span>
          ) : null}
          {sessionLabel?.kind === 'setup' ? (
            <Badge className="shrink-0">{sessionLabel.text}</Badge>
          ) : null}
          {sessionLabel?.kind === 'reason' ? (
            <span
              className="min-w-0 truncate text-xs text-muted-foreground"
              title={sessionLabel.text}
            >
              {sessionLabel.text}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell>{target}</TableCell>
      <TableCell className="font-mono text-xs tabular-nums">
        {state === 'running'
          ? 'In progress'
          : durationLabel(attempt.durationMs)}
      </TableCell>
      <TableCell>{cacheOutcomeLabel(attempt.cacheOutcome)}</TableCell>
    </TableRow>
  )
}

function selectedResultLocation(
  snapshot: StudioRunSnapshot,
  selected: ResultInspectionLocation | undefined,
): ResultInspectionLocation | undefined {
  return selected && findInspectedResult(snapshot, selected)
    ? selected
    : defaultRunAttemptLocation(snapshot)
}
