import { PlayCircleIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useEffect, useState } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '../../components/ui/accordion'
import { Button } from '../../components/ui/button'
import {
  ResultMark,
  type ResultMarkState,
} from '../../components/ui/result-mark'
import { Spinner } from '../../components/ui/spinner'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/tabs'
import type {
  StudioRunRequest,
  StudioScenario,
  StudioSpecification,
} from '../../server/contracts'
import type { ResultInspectionLocation } from '../runs/result/result-inspection'
import type { MatrixCell } from '../runs/result/run-view'
import { durationLabel } from '../runs/run-format'
import type {
  BatchWorkbenchModel,
  SpecificationsWorkbenchModel,
  WorkbenchTarget,
  WorkbenchTotals,
} from './specifications-workbench-model'
import { worstScenarioState } from './specification-result-cells'

type WorkbenchRailProps = {
  canRun: boolean
  model: SpecificationsWorkbenchModel
  onInspectLocation: (location: ResultInspectionLocation) => void
  onRun: (request: StudioRunRequest) => void
  onSelectScenario: (
    specification: StudioSpecification,
    scenario: StudioScenario,
  ) => void
  onNewSpecification?: () => void
  onSelectSpecification: (id: string) => void
  resultCellsFor: (specification: StudioSpecification) => MatrixCell[]
  running: boolean
  selectedScenarioId?: string
  selectedSpecificationId?: string
}

export function WorkbenchRail(props: WorkbenchRailProps) {
  const runKey = props.model.kind === 'batch' ? props.model.runId : 'browse'
  const runAllLabel =
    props.model.kind === 'batch'
      ? `Run all ${props.model.totals.scheduled}`
      : 'Run all Specifications'
  const [tab, setTab] = useState(
    props.model.kind === 'batch' || props.running ? 'queue' : 'specifications',
  )

  useEffect(() => {
    setTab(runKey === 'browse' ? 'specifications' : 'queue')
  }, [runKey])

  useEffect(() => {
    if (props.running) setTab('queue')
  }, [props.running])

  function handleRun(request: StudioRunRequest) {
    setTab('queue')
    props.onRun(request)
  }

  return (
    <aside className="flex h-full min-h-0 min-w-0 flex-col bg-muted/10 xl:overflow-hidden">
      <Tabs
        value={tab}
        onValueChange={setTab}
        className="min-h-0 flex-1 gap-0 overflow-hidden"
      >
        <div className="shrink-0 border-b border-border px-3 py-2">
          <TabsList variant="line" aria-label="Specifications workbench rail">
            <TabsTrigger value="queue">Queue</TabsTrigger>
            <TabsTrigger value="specifications">Specifications</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="queue" className="min-h-0 overflow-hidden">
          <QueueTabContent {...props} onRun={handleRun} />
        </TabsContent>
        <TabsContent
          value="specifications"
          className="min-h-0 overflow-auto p-2"
        >
          {props.onNewSpecification ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mb-2 w-full"
              onClick={props.onNewSpecification}
            >
              New Specification
            </Button>
          ) : null}
          <SpecificationTargets {...props} onRun={handleRun} />
        </TabsContent>
      </Tabs>
      <div className="flex shrink-0 gap-2 border-t border-border p-2">
        <Button
          type="button"
          className="min-w-0 flex-1"
          disabled={!props.canRun || props.running}
          onClick={() => handleRun({})}
        >
          <HugeiconsIcon icon={PlayCircleIcon} strokeWidth={2} aria-hidden />
          {runAllLabel}
        </Button>
      </div>
    </aside>
  )
}

function QueueTabContent(props: WorkbenchRailProps) {
  if (props.model.kind === 'batch') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="min-h-0 flex-1 overflow-auto">
          <QueueGroups {...props} model={props.model} />
        </div>
        <QueueSummary totals={props.model.totals} />
      </div>
    )
  }
  if (props.running) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 p-4 text-sm text-muted-foreground"
      >
        <Spinner />
        Starting run…
      </div>
    )
  }
  return (
    <p className="p-4 text-sm text-muted-foreground">
      Start Run all to monitor the queue here.
    </p>
  )
}

function QueueSummary(props: { totals: WorkbenchTotals }) {
  return (
    <dl className="grid shrink-0 grid-cols-4 border-t border-border px-3 py-2 text-xs">
      <div>
        <dt className="text-muted-foreground">Total</dt>
        <dd className="mt-0.5 font-medium">{props.totals.scheduled}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Queued</dt>
        <dd className="mt-0.5 font-medium">{props.totals.queued}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Passed</dt>
        <dd className="mt-0.5 flex items-center gap-1 text-passed">
          <ResultMark state="passed" /> {props.totals.passed}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Failed</dt>
        <dd className="mt-0.5 flex items-center gap-1 text-destructive">
          <ResultMark state="failed" /> {failedTotal(props.totals)}
        </dd>
      </div>
    </dl>
  )
}

function failedTotal(totals: WorkbenchTotals): number {
  return totals.failed + totals.infrastructureError
}

function SpecificationTargets(props: WorkbenchRailProps) {
  const initiallyExpanded =
    props.selectedSpecificationId ?? props.model.specifications[0]?.id

  return (
    <Accordion
      multiple
      defaultValue={initiallyExpanded ? [initiallyExpanded] : []}
      className="gap-1 rounded-none border-0"
    >
      {props.model.specifications.map((specification) => (
        <SpecificationTarget
          key={specification.id}
          {...props}
          specification={specification}
        />
      ))}
    </Accordion>
  )
}

function SpecificationTarget(
  props: WorkbenchRailProps & { specification: StudioSpecification },
) {
  const selected =
    props.specification.id === props.selectedSpecificationId &&
    !props.selectedScenarioId
  const cells = props.resultCellsFor(props.specification)

  return (
    <AccordionItem
      value={props.specification.id}
      className="not-last:border-b-0 data-open:bg-transparent"
    >
      <AccordionTrigger
        className={
          selected
            ? 'items-center rounded-lg bg-secondary px-3 py-2 hover:no-underline'
            : 'items-center rounded-lg px-3 py-2 hover:bg-muted hover:no-underline'
        }
        onClick={() => props.onSelectSpecification(props.specification.id)}
      >
        <span className="min-w-0 flex-1 wrap-break-word text-left text-[0.8125rem] leading-snug">
          {props.specification.name}
        </span>
        <span className="text-xs text-muted-foreground">
          {props.specification.scenarios.length}
        </span>
      </AccordionTrigger>
      <AccordionContent className="p-2">
        <ul className="space-y-0.5">
          {props.specification.scenarios.map((scenario) => (
            <ScenarioTarget
              key={scenario.id}
              {...props}
              lastState={worstScenarioState(cells, scenario.id)}
              scenario={scenario}
            />
          ))}
        </ul>
      </AccordionContent>
    </AccordionItem>
  )
}

function ScenarioTarget(
  props: WorkbenchRailProps & {
    lastState?: MatrixCell['state']
    scenario: StudioScenario
    specification: StudioSpecification
  },
) {
  const selected =
    props.specification.id === props.selectedSpecificationId &&
    props.scenario.id === props.selectedScenarioId

  function handleSelect() {
    props.onSelectScenario(props.specification, props.scenario)
  }

  function handleRun() {
    handleSelect()
    props.onRun({
      paths: [props.specification.uri],
      scenarioId: props.scenario.id,
    })
  }

  return (
    <li
      data-selected={selected || undefined}
      className={
        selected
          ? 'flex min-w-0 items-stretch gap-1 rounded-lg bg-secondary'
          : 'flex min-w-0 items-stretch gap-1 rounded-lg hover:bg-muted'
      }
    >
      <LastResultMark state={props.lastState} />
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-pressed={selected}
        className="h-auto min-h-8 min-w-0 flex-1 justify-start px-2 py-1.5 text-left whitespace-normal hover:bg-transparent aria-pressed:border-transparent"
        onClick={handleSelect}
      >
        <span className="line-clamp-2 wrap-break-word text-pretty leading-snug">
          {props.scenario.name}
        </span>
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={`Run Scenario ${props.scenario.name}`}
        className="self-center hover:bg-background/40"
        disabled={
          props.running ||
          !props.canRun ||
          props.specification.canRun === false ||
          props.scenario.canRun === false
        }
        onClick={handleRun}
      >
        <HugeiconsIcon icon={PlayCircleIcon} strokeWidth={1.5} aria-hidden />
        Run
      </Button>
    </li>
  )
}

function LastResultMark(props: { state?: MatrixCell['state'] }) {
  const label = props.state ? `Last result: ${props.state}` : 'No result yet'
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="flex w-5 shrink-0 items-center justify-center self-center"
    >
      {props.state === 'running' ? (
        <Spinner className="text-primary" />
      ) : (
        <ResultMark state={props.state ?? 'idle'} />
      )}
    </span>
  )
}

function QueueGroups(
  props: WorkbenchRailProps & { model: BatchWorkbenchModel },
) {
  return (
    <Accordion
      multiple
      defaultValue={['running', 'queued', 'completed']}
      className="rounded-none border-0"
    >
      <QueueGroup
        value="running"
        label="Now running"
        model={props.model}
        targets={props.model.running}
        onInspectLocation={props.onInspectLocation}
      />
      <QueueGroup
        value="queued"
        label="Up next"
        model={props.model}
        targets={props.model.queued}
        onInspectLocation={props.onInspectLocation}
      />
      <QueueGroup
        value="completed"
        label="Completed"
        model={props.model}
        targets={props.model.completed}
        onInspectLocation={props.onInspectLocation}
      />
    </Accordion>
  )
}

function QueueGroup(props: {
  label: string
  model: BatchWorkbenchModel
  onInspectLocation: (location: ResultInspectionLocation) => void
  targets: readonly WorkbenchTarget[]
  value: string
}) {
  return (
    <AccordionItem value={props.value}>
      <AccordionTrigger className="px-3 py-2">
        {props.label} ({props.targets.length})
      </AccordionTrigger>
      <AccordionContent className="px-0 pb-0">
        <ul>
          {props.targets.map((target) => (
            <QueueTarget
              key={target.key}
              model={props.model}
              target={target}
              onInspectLocation={props.onInspectLocation}
            />
          ))}
        </ul>
      </AccordionContent>
    </AccordionItem>
  )
}

function QueueTarget(props: {
  model: BatchWorkbenchModel
  onInspectLocation: (location: ResultInspectionLocation) => void
  target: WorkbenchTarget
}) {
  const state = targetState(props.target)
  const content = (
    <>
      <TargetStateMark state={state} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium">
          {props.target.specificationName}
        </span>
        <span className="block truncate text-[0.6875rem] text-muted-foreground">
          {props.target.scenarioName} · {props.target.profileId}
        </span>
      </span>
      <span className="shrink-0 text-right text-[0.6875rem]">
        <span className={stateLabelClass(state)}>{state}</span>
        {props.target.kind === 'queued' ? null : (
          <span className="block font-mono text-muted-foreground">
            {durationLabel(props.target.durationMs)}
          </span>
        )}
      </span>
    </>
  )

  if (props.target.kind === 'queued') {
    return (
      <li className="flex min-w-0 items-center gap-2 px-3 py-2">{content}</li>
    )
  }
  const location = props.target.location
  const selected = sameLocation(props.model.location, location)
  return (
    <li>
      <Button
        type="button"
        variant={selected ? 'secondary' : 'ghost'}
        aria-pressed={selected}
        className="h-auto w-full min-w-0 justify-start rounded-none px-3 py-2 text-left"
        onClick={() => props.onInspectLocation(location)}
      >
        {content}
      </Button>
    </li>
  )
}

function targetState(target: WorkbenchTarget): ResultMarkState | 'queued' {
  if (target.kind === 'queued') return 'queued'
  if (target.kind === 'running') return 'running'
  return target.state
}

function TargetStateMark(props: { state: ResultMarkState | 'queued' }) {
  return props.state === 'running' ? (
    <Spinner className="text-primary" />
  ) : (
    <ResultMark state={props.state === 'queued' ? 'idle' : props.state} />
  )
}

function stateLabelClass(state: string): string {
  if (state === 'passed') return 'text-passed'
  if (state === 'failed' || state === 'infrastructure-error') {
    return 'text-destructive'
  }
  return 'text-muted-foreground'
}

function sameLocation(
  left: ResultInspectionLocation | undefined,
  right: ResultInspectionLocation,
): boolean {
  return (
    left?.runId === right.runId &&
    left.specificationUri === right.specificationUri &&
    left.scenarioId === right.scenarioId &&
    left.examplesRowId === right.examplesRowId &&
    left.profileId === right.profileId &&
    left.attempt === right.attempt
  )
}
