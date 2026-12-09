import { PauseIcon, PlayIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Button } from '../../components/ui/button'
import type { StudioRunPauseState } from '../../server/contracts'

type RunPauseControlProps = {
  pause?: StudioRunPauseState
  onPause: () => void
  onResume: () => void
}

export function runPauseStatus(pause?: StudioRunPauseState): string {
  if (!pause?.paused) return ''
  if (pause.waitingSteps === 0) return 'Pausing after the current step'
  if (pause.waitingSteps === 1) return 'Paused before the next step'
  return `Paused: ${pause.waitingSteps} Scenarios wait for their next step`
}

/**
 * Holds the running Test run after its current step, and resumes it. This
 * controls the run itself; Follow only controls what the evidence view shows.
 */
export function RunPauseControl(props: RunPauseControlProps) {
  const paused = Boolean(props.pause?.paused)
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={paused ? props.onResume : props.onPause}
      >
        <HugeiconsIcon
          icon={paused ? PlayIcon : PauseIcon}
          strokeWidth={2}
          aria-hidden
        />
        {paused ? 'Resume test run' : 'Pause after step'}
      </Button>
      <span role="status" className="text-xs text-muted-foreground">
        {runPauseStatus(props.pause)}
      </span>
    </>
  )
}
