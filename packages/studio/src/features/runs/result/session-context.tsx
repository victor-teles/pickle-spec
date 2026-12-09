import type { ScenarioAttempt, TestResult } from '@pickle-spec/runner'
import { Button } from '../../../components/ui/button'
import type { StudioRunSnapshot } from '../../../server/contracts'
import type { ResultInspectionLocation } from './result-inspection'
import { sessionContext, sessionRefreshLabel } from './session-presentation'

export function SessionContextLine(props: {
  snapshot: StudioRunSnapshot
  result: TestResult
  attempt: ScenarioAttempt
  onSelectLocation?: (location: ResultInspectionLocation) => void
}) {
  const context = sessionContext(props.snapshot, props.result, props.attempt)
  if (!context) return null
  if (context.kind === 'setup') {
    return (
      <p className="text-xs text-muted-foreground">
        {context.text}
        {context.refresh ? ` · ${sessionRefreshLabel}` : ''}
      </p>
    )
  }
  const setupName = context.setupName ?? 'for this session'
  const { setupLocation, suffix } = context
  const onSelectLocation = props.onSelectLocation
  return (
    <p className="text-xs text-muted-foreground">
      {context.prefix}{' '}
      {setupLocation && onSelectLocation ? (
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-xs"
          onClick={() => onSelectLocation(setupLocation)}
        >
          {setupName}
        </Button>
      ) : (
        <span className="text-foreground">{setupName}</span>
      )}
      {suffix ? ` ${suffix}` : ''}
    </p>
  )
}
