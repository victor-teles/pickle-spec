/** The step that waits at a step gate. */
export interface StepGateContext {
  specificationUri: string
  scenarioName: string
  executionTargetProfileId: string
  attempt: number
  /** Zero-based index of the step about to start. */
  stepIndex: number
  stepCount: number
  /** Keyword and text, for example `When I add the product`. */
  stepText: string
}

/**
 * Decides when the next step of a Scenario may start. The runner asks before
 * every step of an adapter that runs steps one at a time; a running step is
 * never interrupted. Time spent waiting is excluded from the Scenario deadline.
 */
export interface StepGate {
  /** Resolves when the step may start, or when `signal` aborts. */
  beforeStep(context: StepGateContext, signal?: AbortSignal): Promise<void>
}

export interface PauseGateState {
  paused: boolean
  /** Steps waiting to start, in arrival order. */
  waiting: readonly StepGateContext[]
}

/** A step gate that a person controls: `pickle run --step` and Studio's pause. */
export interface PauseGate extends StepGate {
  /** Holds every step that has not started yet. */
  pause(): void
  /** Lets waiting steps go and stops holding new ones. */
  resume(): void
  /** Lets the waiting steps go and keeps holding the next ones. */
  step(): void
  state(): PauseGateState
}

interface Waiter {
  context: StepGateContext
  release(): void
}

export function createPauseGate(
  options: {
    paused?: boolean
    onChange?: (state: PauseGateState) => void
  } = {},
): PauseGate {
  let paused = options.paused ?? false
  let waiters: Waiter[] = []

  function state(): PauseGateState {
    return { paused, waiting: waiters.map((waiter) => waiter.context) }
  }

  function changed(): void {
    options.onChange?.(state())
  }

  function releaseWaiters(): void {
    const released = waiters
    waiters = []
    for (const waiter of released) waiter.release()
  }

  return {
    beforeStep(context, signal) {
      if (!paused || signal?.aborted) return Promise.resolve()
      return new Promise<void>((resolve) => {
        const waiter: Waiter = {
          context,
          release() {
            signal?.removeEventListener('abort', onAbort)
            resolve()
          },
        }
        function onAbort() {
          waiters = waiters.filter((candidate) => candidate !== waiter)
          waiter.release()
          changed()
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        waiters.push(waiter)
        changed()
      })
    },
    pause() {
      if (paused) return
      paused = true
      changed()
    },
    resume() {
      if (!paused && waiters.length === 0) return
      paused = false
      releaseWaiters()
      changed()
    },
    step() {
      if (waiters.length === 0) return
      releaseWaiters()
      changed()
    },
    state,
  }
}
