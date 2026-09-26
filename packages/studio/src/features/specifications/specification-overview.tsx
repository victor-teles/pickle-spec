import type { StructuredSpecification } from '@pickle-spec/spec'
import { useEffect, useState } from 'react'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Skeleton } from '../../components/ui/skeleton'
import type { StudioApi } from '../../lib/studio-api'
import type { StudioSpecification } from '../../server/contracts'
import { specificationBufferSchema } from '../documents/document.schemas'
import type { ResultInspectionLocation } from '../runs/result/result-inspection'
import { reasonMessage } from '../runs/result/result-presentation'
import type { MatrixCell } from '../runs/result/run-view'
import { AttentionList } from './attention-list'
import { ScenarioTable } from './scenario-table'
import { SpecificationSteps } from './specification-steps'

type SpecificationOverviewProps = {
  api: StudioApi
  cells: readonly MatrixCell[]
  focusRequest: number
  focusedScenarioId?: string
  olderResultsTruncated: boolean
  onEdit: () => void
  onOpenResult: (location: ResultInspectionLocation) => void
  profiles: readonly string[]
  specification: StudioSpecification
}

type StructureState =
  | { kind: 'loading' }
  | { kind: 'loaded'; specification: StructuredSpecification }
  | { kind: 'error'; message: string }

function useStructuredSpecification(
  api: StudioApi,
  specification: StudioSpecification,
): StructureState {
  const [state, setState] = useState<StructureState>({ kind: 'loading' })

  useEffect(() => {
    let cancelled = false
    setState({ kind: 'loading' })
    api(
      `/api/documents?uri=${encodeURIComponent(specification.uri)}`,
      specificationBufferSchema,
    ).then(
      (buffer) => {
        if (!cancelled) {
          setState({ kind: 'loaded', specification: buffer.specification })
        }
      },
      (cause: unknown) => {
        if (!cancelled) {
          setState({ kind: 'error', message: reasonMessage(cause) })
        }
      },
    )
    return () => {
      cancelled = true
    }
  }, [api, specification])

  return state
}

export function SpecificationOverview(props: SpecificationOverviewProps) {
  const structure = useStructuredSpecification(props.api, props.specification)
  const profiles =
    props.profiles.length > 0 ? props.profiles : profileIds(props.cells)

  function handleSelectCell(cell: MatrixCell) {
    if (cell.location) props.onOpenResult(cell.location)
  }

  return (
    <section
      aria-labelledby="specification-overview-title"
      className="flex min-h-0 min-w-0 flex-col overflow-auto"
    >
      <header className="flex flex-wrap items-start gap-3 border-b border-border px-3 py-3 sm:px-4">
        <div className="min-w-0 flex-1 space-y-1">
          <h2
            id="specification-overview-title"
            className="studio-display text-lg wrap-break-word"
          >
            {props.specification.name}
          </h2>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {props.specification.uri}
          </p>
          <div className="flex flex-wrap gap-1">
            {props.specification.state ? (
              <Badge>{props.specification.state}</Badge>
            ) : null}
            {(props.specification.tags ?? []).map((tag) => (
              <Badge key={tag}>{tag}</Badge>
            ))}
          </div>
        </div>
        <Button type="button" variant="outline" onClick={props.onEdit}>
          Edit Specification
        </Button>
      </header>
      <div className="space-y-6 px-3 py-4 sm:px-4">
        <AttentionList cells={props.cells} onSelect={handleSelectCell} />
        <div className="space-y-2">
          <h3 className="studio-display text-sm">Scenarios</h3>
          <ScenarioTable
            cells={props.cells}
            focusRequest={props.focusRequest}
            focusedScenarioId={props.focusedScenarioId}
            focusTargetId={props.focusedScenarioId}
            onSelect={handleSelectCell}
            profiles={profiles}
            scenarios={props.specification.scenarios}
          />
          {props.olderResultsTruncated ? (
            <p className="text-xs text-muted-foreground">
              Results older than the most recent Test runs are not loaded.
            </p>
          ) : null}
        </div>
        <div className="space-y-3">
          <h3 className="studio-display text-sm">Steps</h3>
          <StructureContent state={structure} />
        </div>
      </div>
    </section>
  )
}

function StructureContent(props: { state: StructureState }) {
  if (props.state.kind === 'loading') {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    )
  }
  if (props.state.kind === 'error') {
    return (
      <p role="alert" className="text-sm text-destructive">
        {props.state.message}
      </p>
    )
  }
  return <SpecificationSteps specification={props.state.specification} />
}

function profileIds(cells: readonly MatrixCell[]): string[] {
  return [...new Set(cells.map((cell) => cell.profileId))]
}
