/** A file-system signal that can make watch mode start another Test run. */
export type WatchChange =
  | { kind: 'initial' }
  | { kind: 'configuration' }
  | { kind: 'specification'; uri: string }

/** Changes collected while the debounce window was open or a run was active. */
export interface WatchBatch {
  initial: boolean
  configuration: boolean
  uris: string[]
}

export interface WatchSchedulerOptions {
  debounceMs: number
  run: (batch: WatchBatch) => Promise<void>
  onError: (cause: unknown) => void
}

export interface WatchScheduler {
  /** Queues a change; `initial` runs immediately, other changes are debounced. */
  notify(change: WatchChange): void
  /** Whether a watch cycle is running now. */
  active(): boolean
  /** Drops queued changes and resolves when the active cycle settles. */
  stop(): Promise<void>
}

interface PendingChanges {
  initial: boolean
  configuration: boolean
  uris: Set<string>
}

function emptyPending(): PendingChanges {
  return { initial: false, configuration: false, uris: new Set() }
}

function addChange(pending: PendingChanges, change: WatchChange): void {
  if (change.kind === 'initial') pending.initial = true
  else if (change.kind === 'configuration') pending.configuration = true
  else pending.uris.add(change.uri)
}

/**
 * Debounces bursts of file changes and never runs two cycles at once: changes
 * that arrive during a run are merged into one pending rerun.
 */
export function createWatchScheduler(
  options: WatchSchedulerOptions,
): WatchScheduler {
  let pending: PendingChanges | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let stopped = false

  function flush(): void {
    timer = undefined
    if (stopped || running || !pending) return
    const batch: WatchBatch = {
      initial: pending.initial,
      configuration: pending.configuration,
      uris: [...pending.uris].toSorted(),
    }
    pending = undefined
    running = options
      .run(batch)
      .catch(options.onError)
      .finally(() => {
        running = undefined
        if (!timer) flush()
      })
  }

  return {
    notify(change) {
      if (stopped) return
      pending ??= emptyPending()
      addChange(pending, change)
      if (timer) clearTimeout(timer)
      if (change.kind === 'initial') {
        flush()
        return
      }
      timer = setTimeout(flush, options.debounceMs)
    },
    active() {
      return running !== undefined
    },
    async stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      timer = undefined
      pending = undefined
      await running
    },
  }
}
