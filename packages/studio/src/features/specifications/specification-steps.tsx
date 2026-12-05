import type {
  StructuredChild,
  StructuredScenario,
  StructuredSpecification,
  StructuredStep,
} from '@pickle-spec/spec'
import type { ReactNode } from 'react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table'

type SpecificationStepsProps = {
  specification: StructuredSpecification
}

export function SpecificationSteps(props: SpecificationStepsProps) {
  if (props.specification.children.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        This Specification has no Scenarios yet.
      </p>
    )
  }
  return (
    <div className="space-y-5">
      {props.specification.children.map((child, index) => (
        <StructuredChildView
          key={`${child.kind}-${child.name}-${index}`}
          child={child}
        />
      ))}
    </div>
  )
}

function StructuredChildView(props: { child: StructuredChild }) {
  const { child } = props
  if (child.kind === 'background') {
    return (
      <StepGroup title={child.name || 'Background'} label="Background">
        <StepList steps={child.steps} />
      </StepGroup>
    )
  }
  if (child.kind === 'scenario') return <ScenarioSteps scenario={child} />
  return (
    <section className="space-y-4 border-l border-border pl-3">
      <h4 className="text-sm font-semibold">
        <span className="text-muted-foreground">Rule: </span>
        {child.name}
      </h4>
      {child.children.map((ruleChild, index) => (
        <StructuredChildView
          key={`${ruleChild.kind}-${ruleChild.name}-${index}`}
          child={ruleChild}
        />
      ))}
    </section>
  )
}

function ScenarioSteps(props: { scenario: StructuredScenario }) {
  const { scenario } = props
  return (
    <StepGroup title={scenario.name} label={scenario.keyword}>
      <StepList steps={scenario.steps} />
      {scenario.examples.map((examples, index) => (
        <div key={`${examples.name}-${index}`} className="space-y-1 pl-4">
          <p className="text-xs font-medium text-muted-foreground">
            Examples{examples.name ? `: ${examples.name}` : ''}
          </p>
          <DataTable header={examples.header} rows={examples.rows} />
        </div>
      ))}
    </StepGroup>
  )
}

function StepGroup(props: {
  children: ReactNode
  label: string
  title: string
}) {
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">
        <span className="text-muted-foreground">{props.label}: </span>
        {props.title}
      </h4>
      {props.children}
    </section>
  )
}

function StepList(props: { steps: readonly StructuredStep[] }) {
  if (props.steps.length === 0) {
    return <p className="pl-4 text-sm text-muted-foreground">No steps yet.</p>
  }
  return (
    <ol className="space-y-1 pl-4 font-mono text-[0.8125rem] leading-relaxed">
      {props.steps.map((step, index) => (
        <li key={`${step.keyword}${step.text}-${index}`} className="space-y-1">
          <p className="wrap-break-word">
            <strong className="font-semibold">{step.keyword.trim()}</strong>{' '}
            {step.text}
          </p>
          {step.argument?.dataTable ? (
            <DataTable
              header={step.argument.dataTable[0] ?? []}
              rows={step.argument.dataTable.slice(1)}
            />
          ) : null}
          {step.argument?.docString !== undefined ? (
            <pre className="overflow-auto rounded-md border border-border bg-muted/20 p-2 text-xs whitespace-pre-wrap">
              {step.argument.docString}
            </pre>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

function DataTable(props: {
  header: readonly string[]
  rows: readonly (readonly string[])[]
}) {
  return (
    <div className="max-w-full overflow-auto">
      <Table className="font-mono text-xs">
        <TableHeader>
          <TableRow>
            {props.header.map((cell, index) => (
              <TableHead key={`${cell}-${index}`}>{cell}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.rows.map((row, rowIndex) => (
            <TableRow key={rowIndex}>
              {row.map((cell, index) => (
                <TableCell key={`${cell}-${index}`}>{cell}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
