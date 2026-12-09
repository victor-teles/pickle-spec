import type { TestRunSummary } from '@pickle-spec/runner'
import type { Dispatch, SetStateAction } from 'react'
import { Badge } from '../../../components/ui/badge'
import { Button, buttonVariants } from '../../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu'
import { ResultMark } from '../../../components/ui/result-mark'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../components/ui/table'
import { useVirtualWindow } from '../../../hooks/use-virtual-window'
import type { StudioRunRequest } from '../../../server/contracts'
import { resultBadgeVariant } from '../result/result-presentation'
import { durationLabel, resultCountLabel } from '../run-format'
import type { RunListItem } from '../runs-model'
import { VirtualTableSpacer } from '../virtual-table-spacer'

const runRowHeight = 68
const runColumnCount = 6

type RunTableProps = {
  items: readonly RunListItem[]
  selectedRunIds: readonly string[]
  pinnedRunIds: ReadonlySet<string>
  specificationNames: ReadonlyMap<string, string>
  runsBlocked: boolean
  onOpen: (runId: string) => void
  onPin: (runId: string, pinned: boolean) => void
  onRerun: (request: StudioRunRequest) => Promise<string | undefined>
  onSelect: Dispatch<SetStateAction<string[]>>
}

export function RunTable(props: RunTableProps) {
  const runWindow = useVirtualWindow<HTMLDivElement>({
    count: props.items.length,
    itemSize: runRowHeight,
  })
  const visibleItems = props.items.slice(runWindow.start, runWindow.end)

  return (
    <section
      ref={runWindow.containerRef}
      aria-label="Scrollable Test run history"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users must be able to scroll a virtualized region
      tabIndex={0}
      className="max-h-[36rem] overflow-auto rounded-lg border border-border bg-card"
    >
      <Table aria-label="Test run history">
        <TableHeader>
          <TableRow>
            <TableHead>State</TableHead>
            <TableHead>Specification</TableHead>
            <TableHead>When</TableHead>
            <TableHead>Duration</TableHead>
            <TableHead>Target</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <VirtualTableSpacer
            height={runWindow.before}
            colSpan={runColumnCount}
          />
          {visibleItems.map((item) => (
            <RunTableRow {...props} {...item} key={item.summary.id} />
          ))}
          <VirtualTableSpacer
            height={runWindow.after}
            colSpan={runColumnCount}
          />
        </TableBody>
      </Table>
    </section>
  )
}

const explorationRoleLabels = {
  explore: 'Exploration',
  confirm: 'Finding confirmation',
} as const

function specificationLabel(
  summary: TestRunSummary,
  specificationNames: ReadonlyMap<string, string>,
): string {
  if (summary.exploration?.role === 'explore') return 'Exploration'
  return (
    summary.specificationUris
      .map((uri) => specificationNames.get(uri) ?? uri)
      .join(', ') || 'No Specification'
  )
}

function RunTableRow(props: Omit<RunTableProps, 'items'> & RunListItem) {
  const { summary, state } = props
  const selected = props.selectedRunIds.includes(summary.id)
  const pinned = props.pinnedRunIds.has(summary.id)
  const specifications = specificationLabel(summary, props.specificationNames)

  function handleOpen() {
    props.onOpen(summary.id)
  }

  return (
    <TableRow
      data-state={selected ? 'selected' : undefined}
      style={{ height: runRowHeight }}
    >
      <TableCell>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={
              state === 'running' ? 'running' : resultBadgeVariant(state)
            }
          >
            <ResultMark state={state} /> {state}
          </Badge>
          {pinned ? <Badge>Pinned</Badge> : null}
          {summary.exploration ? (
            <Badge>{explorationRoleLabels[summary.exploration.role]}</Badge>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="max-w-[24rem]">
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          <Button
            type="button"
            variant="link"
            aria-label={`Open run ${summary.id}: ${specifications}`}
            className="h-auto max-w-full justify-start truncate p-0 text-left text-foreground active:opacity-65"
            onClick={handleOpen}
          >
            <span className="truncate">{specifications}</span>
          </Button>
          <span className="text-muted-foreground">
            {summary.suite ?? 'Ad hoc selection'} ·{' '}
            {resultCountLabel(summary.resultCount)}
            {summary.sourceRunId ? ` · Rerun of ${summary.sourceRunId}` : ''}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col items-start gap-0.5">
          <time dateTime={summary.startedAt}>
            {summary.startedAt
              ? new Date(summary.startedAt).toLocaleString()
              : 'Starting'}
          </time>
          <span className="font-mono text-muted-foreground">{summary.id}</span>
        </div>
      </TableCell>
      <TableCell className="font-mono tabular-nums">
        {durationLabel(summary.durationMs)}
      </TableCell>
      <TableCell>
        {summary.executionTargetProfileIds.join(', ') || 'None'}
      </TableCell>
      <TableCell className="text-right">
        <RunRowMenu
          summary={summary}
          selected={selected}
          pinned={pinned}
          selectionFull={props.selectedRunIds.length === 2}
          runsBlocked={props.runsBlocked}
          onOpen={handleOpen}
          onPin={props.onPin}
          onRerun={props.onRerun}
          onSelect={props.onSelect}
        />
      </TableCell>
    </TableRow>
  )
}

function RunRowMenu(props: {
  summary: TestRunSummary
  selected: boolean
  pinned: boolean
  selectionFull: boolean
  runsBlocked: boolean
  onOpen: () => void
  onPin: (runId: string, pinned: boolean) => void
  onRerun: (request: StudioRunRequest) => Promise<string | undefined>
  onSelect: Dispatch<SetStateAction<string[]>>
}) {
  const { summary } = props
  const rerunDisabled =
    props.runsBlocked ||
    Boolean(summary.exploration) ||
    (summary.state !== 'failed' && summary.state !== 'infrastructure-error')

  function handleSelectionChange(checked: boolean) {
    props.onSelect((current) =>
      checked
        ? [...current, summary.id]
        : current.filter((id) => id !== summary.id),
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        aria-label={`Actions for run ${summary.id}`}
        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
      >
        Actions
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Run {summary.id}</DropdownMenuLabel>
          <DropdownMenuItem onClick={props.onOpen}>Open run</DropdownMenuItem>
          <DropdownMenuItem
            disabled={rerunDisabled}
            onClick={() =>
              void props.onRerun({ rerunId: summary.id, failures: true })
            }
          >
            Rerun failures
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuCheckboxItem
            checked={props.selected}
            disabled={!props.selected && props.selectionFull}
            onCheckedChange={handleSelectionChange}
          >
            Select for comparison
          </DropdownMenuCheckboxItem>
          <DropdownMenuItem
            onClick={() => props.onPin(summary.id, !props.pinned)}
          >
            <span className="flex flex-col items-start gap-0.5">
              <span>{props.pinned ? 'Unpin' : 'Pin'}</span>
              <span className="text-xs text-muted-foreground">
                {props.pinned
                  ? 'Allow retention to delete this Test run.'
                  : 'Protect this Test run from retention deletion.'}
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
