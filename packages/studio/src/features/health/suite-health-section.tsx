import type {
  SuiteHealth,
  SuiteHealthRun,
  SuiteHealthScenario,
} from '@pickle-spec/runner'
import {
  defaultSuiteHealthWindowSize,
  isSuiteHealthWindowSize,
  type SuiteHealthQuery,
  suiteHealthWindowSizes,
} from '@pickle-spec/runner/schemas'
import { type MouseEvent, useState } from 'react'
import { LedgerLoadingSkeleton } from '../../components/loading-skeletons'
import { Badge } from '../../components/ui/badge'
import { Button, ButtonLink, buttonVariants } from '../../components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '../../components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'
import { ResultMark } from '../../components/ui/result-mark'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table'
import type { StudioApi } from '../../lib/studio-api'
import type { StudioRunsIndex } from '../../server/contracts'
import { FilterMenu } from '../runs/components/run-filters'
import type { FilterOption } from '../runs/hooks/use-runs-dashboard'
import { resultBadgeVariant } from '../runs/result/result-presentation'
import { durationLabel } from '../runs/run-format'
import {
  barWidthPercent,
  missingValue,
  percentLabel,
  type SuiteHealthTile,
  suiteHealthEmptyMessage,
  suiteHealthRevisionOptions,
  suiteHealthTiles,
  suiteHealthWindowSummary,
} from './suite-health-model'
import { type SuiteHealthState, useSuiteHealth } from './use-suite-health'

export type SuiteHealthScenarioLink = {
  href: string
  onOpen: () => void
}

type SuiteHealthLinks = {
  scenarioLink?: (
    scenario: SuiteHealthScenario,
  ) => SuiteHealthScenarioLink | undefined
  onOpenRun: (runId: string) => void
}

export type SuiteHealthPanelProps = SuiteHealthLinks & {
  state: SuiteHealthState
  query: SuiteHealthQuery
  options: {
    suites: readonly FilterOption[]
    profiles: readonly FilterOption[]
  }
  onQueryChange: (query: SuiteHealthQuery) => void
  /** Opens the per-Scenario and per-run Details on first render. */
  detailsOpen?: boolean
}

type SuiteHealthSectionProps = SuiteHealthLinks & {
  api: StudioApi
  /** Suite health reloads with the Runs index, so finished runs are counted. */
  runsIndex: StudioRunsIndex | undefined
  options: SuiteHealthPanelProps['options']
}

/** Suite health for the Runs page: loads its own window and filters. */
export function SuiteHealthSection(props: SuiteHealthSectionProps) {
  const [query, setQuery] = useState<SuiteHealthQuery>({
    runs: defaultSuiteHealthWindowSize,
  })
  const state = useSuiteHealth(props.api, query, props.runsIndex)
  return (
    <SuiteHealthPanel
      state={state}
      query={query}
      options={props.options}
      onQueryChange={setQuery}
      scenarioLink={props.scenarioLink}
      onOpenRun={props.onOpenRun}
    />
  )
}

export function SuiteHealthPanel(props: SuiteHealthPanelProps) {
  return (
    <section
      aria-labelledby="suite-health-title"
      className="space-y-4 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="suite-health-title" className="studio-display text-sm">
            Suite health
          </h2>
          <p className="text-xs text-muted-foreground">
            Measured from finished Test runs in local history. Every rate names
            its denominator; data a run did not record shows as {missingValue}.
          </p>
        </div>
        <SuiteHealthControls {...props} />
      </div>
      <SuiteHealthBody {...props} />
    </section>
  )
}

function SuiteHealthControls(props: SuiteHealthPanelProps) {
  const { query } = props
  return (
    <div className="flex flex-wrap items-center gap-2">
      <WindowMenu
        value={query.runs ?? defaultSuiteHealthWindowSize}
        onValue={(runs) => props.onQueryChange({ ...query, runs })}
      />
      <FilterMenu
        label="Suite"
        value={query.suite}
        options={props.options.suites}
        onValue={(suite) => props.onQueryChange({ ...query, suite })}
      />
      <FilterMenu
        label="Target"
        value={query.profile}
        options={props.options.profiles}
        onValue={(profile) => props.onQueryChange({ ...query, profile })}
      />
      <RevisionMenu {...props} />
    </div>
  )
}

/**
 * Lists the application revisions recorded by runs in the window. Disabled
 * while figures load and when no run in the window records a revision.
 */
function RevisionMenu(props: SuiteHealthPanelProps) {
  const { query, state } = props
  const options = suiteHealthRevisionOptions(
    state.kind === 'ready' ? state.health : undefined,
    query.revision,
  )
  const noneRecorded = state.kind === 'ready' && options.length === 0
  return (
    <FilterMenu
      label="Revision"
      value={query.revision}
      options={options}
      disabled={options.length === 0}
      emptyLabel={noneRecorded ? 'None recorded' : undefined}
      onValue={(revision) => props.onQueryChange({ ...query, revision })}
    />
  )
}

function WindowMenu(props: {
  value: number
  onValue: (value: (typeof suiteHealthWindowSizes)[number]) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        className={buttonVariants({ variant: 'outline' })}
      >
        Window: last {props.value} runs
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Finished Test runs</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={String(props.value)}
            onValueChange={(value) => {
              const size = Number(value)
              if (isSuiteHealthWindowSize(size)) props.onValue(size)
            }}
          >
            {suiteHealthWindowSizes.map((size) => (
              <DropdownMenuRadioItem key={size} value={String(size)}>
                Last {size} runs
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SuiteHealthBody(props: SuiteHealthPanelProps) {
  const { state } = props
  if (state.kind === 'loading') {
    return <LedgerLoadingSkeleton label="Loading suite health" />
  }
  if (state.kind === 'error') {
    return (
      <p role="alert" className="text-sm text-destructive">
        Suite health could not be loaded: {state.message}
      </p>
    )
  }
  const { health } = state
  if (health.window.countedRuns === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
        {suiteHealthEmptyMessage(props.query)}
      </p>
    )
  }
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {suiteHealthWindowSummary(health)}
      </p>
      <SuiteHealthTiles tiles={suiteHealthTiles(health)} />
      <SuiteHealthDetails {...props} health={health} />
    </div>
  )
}

function SuiteHealthTiles(props: { tiles: readonly SuiteHealthTile[] }) {
  return (
    <div role="group" aria-label="Suite health figures">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        {props.tiles.map((tile) => (
          <div
            key={tile.id}
            data-tile={tile.id}
            data-missing={tile.missing ? 'true' : undefined}
            className="min-w-0 space-y-1 border-l border-border pl-3"
          >
            <dt className="text-[0.6875rem] font-semibold tracking-[0.04em] text-muted-foreground uppercase">
              {tile.label}
            </dt>
            <dd className="font-mono text-lg text-foreground tabular-nums">
              {tile.missing ? (
                <>
                  <span aria-hidden="true">{missingValue}</span>
                  <span className="sr-only">Not measured</span>
                </>
              ) : (
                tile.value
              )}
            </dd>
            <dd className="text-xs text-foreground/85">{tile.detail}</dd>
            {tile.note ? (
              <dd className="text-xs text-muted-foreground">{tile.note}</dd>
            ) : null}
          </div>
        ))}
      </dl>
    </div>
  )
}

function SuiteHealthDetails(
  props: SuiteHealthPanelProps & { health: SuiteHealth },
) {
  const { health } = props
  return (
    <Collapsible defaultOpen={props.detailsOpen}>
      <CollapsibleTrigger
        render={<Button type="button" variant="outline" size="sm" />}
      >
        Scenario and run details
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 pt-3">
        <div className="grid gap-4 xl:grid-cols-3">
          <ScenarioRanking
            title="Slowest Scenarios"
            empty="No executed Test results."
            scenarios={health.scenarios.slowest}
            figureLabel="Median"
            figure={(scenario) =>
              scenario.medianDurationMs === undefined
                ? missingValue
                : durationLabel(scenario.medianDurationMs)
            }
            denominator={(scenario) => `${scenario.executed} executed`}
            scenarioLink={props.scenarioLink}
          />
          <ScenarioRanking
            title="Flakiest Scenarios"
            empty="No Scenario passed only after a retry."
            scenarios={health.scenarios.flakiest}
            figureLabel="Flaky"
            figure={(scenario) =>
              percentLabel({ count: scenario.flaky, total: scenario.executed })
            }
            denominator={(scenario) =>
              `${scenario.flaky} of ${scenario.executed} executed`
            }
            scenarioLink={props.scenarioLink}
          />
          <ScenarioRanking
            title="Most inferences"
            empty="No Scenario recorded an inference."
            scenarios={health.scenarios.mostInferences}
            figureLabel="Inferences"
            figure={(scenario) =>
              scenario.inferenceCount === undefined
                ? missingValue
                : String(scenario.inferenceCount)
            }
            denominator={(scenario) =>
              `${scenario.results} ${scenario.results === 1 ? 'result' : 'results'}, all attempts`
            }
            scenarioLink={props.scenarioLink}
          />
        </div>
        <RunsInWindow runs={health.runs} onOpenRun={props.onOpenRun} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function ScenarioRanking(props: {
  title: string
  empty: string
  scenarios: readonly SuiteHealthScenario[]
  figureLabel: string
  figure: (scenario: SuiteHealthScenario) => string
  denominator: (scenario: SuiteHealthScenario) => string
  scenarioLink?: SuiteHealthLinks['scenarioLink']
}) {
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-[0.8125rem] font-medium">{props.title}</h3>
      {props.scenarios.length === 0 ? (
        <p className="text-xs text-muted-foreground">{props.empty}</p>
      ) : (
        <div className="overflow-auto rounded-lg border border-border">
          <Table aria-label={props.title}>
            <TableHeader>
              <TableRow>
                <TableHead>Scenario</TableHead>
                <TableHead>Target</TableHead>
                <TableHead className="text-right">
                  {props.figureLabel}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {props.scenarios.map((scenario) => (
                <TableRow key={scenarioRowKey(scenario)}>
                  <TableCell className="max-w-[16rem]">
                    <ScenarioName
                      scenario={scenario}
                      link={props.scenarioLink?.(scenario)}
                    />
                  </TableCell>
                  <TableCell>{scenario.profileId}</TableCell>
                  <TableCell className="text-right">
                    <div className="font-mono tabular-nums">
                      {props.figure(scenario)}
                    </div>
                    <div className="text-muted-foreground">
                      {props.denominator(scenario)}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}

function scenarioRowKey(scenario: SuiteHealthScenario): string {
  return [
    scenario.specificationUri,
    scenario.scenarioId,
    scenario.examplesRowId ?? '',
    scenario.profileId,
  ].join('\u0000')
}

function ScenarioName(props: {
  scenario: SuiteHealthScenario
  link?: SuiteHealthScenarioLink
}) {
  const { scenario, link } = props
  function handleOpen(event: MouseEvent<HTMLAnchorElement>) {
    if (
      !link ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    event.preventDefault()
    link.onOpen()
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      {link ? (
        <ButtonLink
          variant="link"
          href={link.href}
          onClick={handleOpen}
          className="h-auto max-w-full justify-start truncate p-0 text-left text-xs font-normal text-foreground"
        >
          <span className="truncate">{scenario.scenarioName}</span>
        </ButtonLink>
      ) : (
        <span className="block max-w-full truncate">
          {scenario.scenarioName}
        </span>
      )}
      <span className="max-w-full truncate text-muted-foreground">
        {scenario.specificationName}
        {scenario.examplesRowId ? ' · Examples row' : ''}
      </span>
    </div>
  )
}

function RunsInWindow(props: {
  runs: readonly SuiteHealthRun[]
  onOpenRun: (runId: string) => void
}) {
  const longest = Math.max(0, ...props.runs.map((run) => run.durationMs))
  return (
    <div className="space-y-2">
      <h3 className="text-[0.8125rem] font-medium">Runs in this window</h3>
      <div className="overflow-auto rounded-lg border border-border">
        <Table aria-label="Runs in this suite health window">
          <TableHeader>
            <TableRow>
              <TableHead>Finished</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Passed</TableHead>
              <TableHead>Flaky</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Cache hits</TableHead>
              <TableHead>Inferences</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.runs.map((run) => (
              <TableRow key={run.id}>
                <TableCell>
                  <div className="flex flex-col items-start gap-0.5">
                    <time dateTime={run.finishedAt}>
                      {new Date(run.finishedAt).toLocaleString()}
                    </time>
                    <span className="font-mono text-muted-foreground">
                      {runOrigin(run)}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={resultBadgeVariant(run.state)}>
                    <ResultMark state={run.state} /> {run.state}
                  </Badge>
                </TableCell>
                <TableCell className="font-mono tabular-nums">
                  {run.executed === 0
                    ? missingValue
                    : `${run.passed} of ${run.executed}`}
                </TableCell>
                <TableCell className="font-mono tabular-nums">
                  {run.executed === 0
                    ? missingValue
                    : `${run.flaky} of ${run.executed}`}
                </TableCell>
                <TableCell>
                  <div className="flex min-w-32 items-center gap-2">
                    <div
                      aria-hidden="true"
                      className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary"
                    >
                      <div
                        className="h-full rounded-full bg-foreground/40"
                        style={{
                          width: `${barWidthPercent(run.durationMs, longest)}%`,
                        }}
                      />
                    </div>
                    <span className="font-mono tabular-nums">
                      {durationLabel(run.durationMs)}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="font-mono tabular-nums">
                  {run.cacheLookups === 0
                    ? missingValue
                    : `${run.cacheHits} of ${run.cacheLookups}`}
                </TableCell>
                <TableCell className="font-mono tabular-nums">
                  {run.inferenceCount === undefined
                    ? missingValue
                    : run.inferenceCount}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Inspect Test run ${run.id}`}
                    onClick={() => props.onOpenRun(run.id)}
                  >
                    Inspect
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        {missingValue} means the run has no executed Test result, no cache
        lookup, or no recorded inference count.
      </p>
    </div>
  )
}

function runOrigin(run: SuiteHealthRun): string {
  if (run.mergedFromCount) {
    return `${run.id} · merged from ${run.mergedFromCount} shards`
  }
  if (run.shard) {
    return `${run.id} · shard ${run.shard.index} of ${run.shard.total}`
  }
  return run.id
}
