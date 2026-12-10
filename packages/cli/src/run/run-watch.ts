import { join, relative, resolve } from 'node:path'
import type { RunCommandInput } from '../command-inputs'
import {
  resolveConfigFile,
  defaultSpecificationGlob,
  loadConfig,
} from '../configuration/config'
import { errorMessage } from '../terminal/command-error'
import {
  type RunCycleInput,
  type RunCycleOutcome,
  runCycle,
} from './run-command'
import { testResultSummary } from './run-report'
import {
  fileFingerprint,
  type ProjectFileWatcher,
  specificationFingerprints,
  watchProjectFiles,
} from './watch/watch-files'
import { createWatchScheduler, type WatchBatch } from './watch/watch-scheduler'

const defaultDebounceMs = 200

export interface WatchCommandOptions {
  root?: string
  debounceMs?: number
  runCycle?: (input: RunCycleInput) => Promise<RunCycleOutcome>
  report?: (line: string) => void
  reportError?: (line: string) => void
  /** Stops watching; defaults to the first Ctrl-C (SIGINT). */
  stopSignal?: AbortSignal
}

interface WatchState {
  patterns: string[]
  fingerprints: Map<string, string>
  configurationFingerprint: string | undefined
  watcher: ProjectFileWatcher | undefined
  cycle: number
  stopping: boolean
  /** Aborted on stop so a cycle that has not started its run yet is cancelled too. */
  stopController: AbortController
}

interface WatchContext {
  args: RunCommandInput
  root: string
  configurationPath: string
  options: WatchCommandOptions
  report: (line: string) => void
  reportError: (line: string) => void
  state: WatchState
  onChange: Parameters<typeof watchProjectFiles>[1]
  onWatchError: Parameters<typeof watchProjectFiles>[2]
}

/** Rejects `run` options that cannot repeat on every save. */
export function assertWatchCompatible(args: RunCommandInput): void {
  if (args.rerunId !== undefined || args.failures) {
    throw new Error(
      '--watch cannot be combined with --rerun or --failures: a rerun replays one persisted Test run. ' +
        'Run pickle run --rerun <id> --failures without --watch, or select Scenarios with a path, --tag, or --scenario.',
    )
  }
  if (args.outputs?.length) {
    throw new Error(
      '--watch cannot be combined with --output: every cycle would overwrite the same files. ' +
        'Each cycle is a persisted Test run; export one with pickle export <id> --output <format=path>.',
    )
  }
  if (args.reporter === 'ndjson') {
    throw new Error(
      '--watch cannot be combined with --reporter ndjson: watch mode prints human-readable cycle summaries. ' +
        'Remove --reporter ndjson, or run without --watch to stream run events.',
    )
  }
}

async function specificationPatterns(
  args: RunCommandInput,
  root: string,
): Promise<string[]> {
  if (args.pattern) return [args.pattern]
  const config = await loadConfig(args.configPath, root)
  return [config.specifications ?? defaultSpecificationGlob].flat()
}

function startWatching(context: WatchContext): void {
  context.state.watcher?.close()
  context.state.watcher = watchProjectFiles(
    {
      root: context.root,
      specificationPatterns: context.state.patterns,
      configurationPath: context.configurationPath,
    },
    context.onChange,
    context.onWatchError,
  )
}

/** Keeps only Specifications whose content differs from the last cycle. */
async function changedSpecifications(
  context: WatchContext,
  uris: readonly string[],
): Promise<string[]> {
  const changed: string[] = []
  for (const uri of uris) {
    const fingerprint = await fileFingerprint(join(context.root, uri))
    if (fingerprint === context.state.fingerprints.get(uri)) continue
    if (fingerprint) {
      context.state.fingerprints.set(uri, fingerprint)
      changed.push(uri)
    } else {
      context.state.fingerprints.delete(uri)
      context.report(`WATCH ${uri} was removed`)
    }
  }
  return changed
}

async function configurationChanged(context: WatchContext): Promise<boolean> {
  const fingerprint = await fileFingerprint(context.configurationPath)
  if (fingerprint === context.state.configurationFingerprint) return false
  context.state.configurationFingerprint = fingerprint
  try {
    const patterns = await specificationPatterns(context.args, context.root)
    if (patterns.join('\n') !== context.state.patterns.join('\n')) {
      context.state.patterns = patterns
      context.state.fingerprints = await specificationFingerprints(
        context.root,
        patterns,
      )
      startWatching(context)
    }
  } catch {
    // The cycle reports the invalid configuration; keep the current watchers.
  }
  return true
}

type CycleSelection = {
  specificationUris?: string[]
  description: string
}

async function cycleSelection(
  context: WatchContext,
  batch: WatchBatch,
): Promise<CycleSelection | undefined> {
  if (batch.initial) return { description: 'initial run' }
  const configuration =
    batch.configuration && (await configurationChanged(context))
  const uris = await changedSpecifications(context, batch.uris)
  if (configuration) {
    return {
      description: `${relative(context.root, context.configurationPath)} changed; running the full selection`,
    }
  }
  if (uris.length === 0) return undefined
  return {
    specificationUris: uris,
    description: `${uris.join(', ')} changed; running ${uris.length === 1 ? 'its' : 'their'} Scenarios`,
  }
}

function outcomeLabel(outcome: RunCycleOutcome): string {
  if (outcome.exitCode === 0) return 'passed'
  if (outcome.exitCode === 130) return 'cancelled'
  if (outcome.exitCode === 1) return 'failed'
  return 'finished with output errors'
}

async function runWatchCycle(
  context: WatchContext,
  batch: WatchBatch,
): Promise<void> {
  const selection = await cycleSelection(context, batch)
  if (!selection || context.state.stopping) return
  const cycle = ++context.state.cycle
  context.report(`WATCH cycle ${cycle}: ${selection.description}`)
  try {
    const outcome = await (context.options.runCycle ?? runCycle)({
      ...context.args,
      watch: undefined,
      specificationUris: selection.specificationUris,
      signal: context.state.stopController.signal,
    })
    const summary = [
      `WATCH cycle ${cycle} ${outcomeLabel(outcome)}`,
      outcome.results.length > 0 ? testResultSummary(outcome.results) : '',
      outcome.runId ? `Test run ${outcome.runId}` : '',
    ].filter(Boolean)
    context.report(summary.join(' · '))
  } catch (error) {
    context.reportError(
      `WATCH cycle ${cycle} could not run: ${errorMessage(error)}`,
    )
  }
  if (!context.state.stopping) {
    context.report('WATCH waiting for changes. Press Ctrl-C to stop.')
  }
}

interface StopRequest {
  requested: Promise<void>
  dispose: () => void
}

function stopRequested(options: WatchCommandOptions): StopRequest {
  const stop = Promise.withResolvers<void>()
  if (options.stopSignal) {
    const signal = options.stopSignal
    if (signal.aborted) stop.resolve()
    signal.addEventListener('abort', () => stop.resolve(), { once: true })
    return { requested: stop.promise, dispose: () => {} }
  }
  let interrupts = 0
  const onSigint = () => {
    interrupts += 1
    if (interrupts > 1) process.exit(130)
    stop.resolve()
  }
  process.on('SIGINT', onSigint)
  return {
    requested: stop.promise,
    dispose: () => process.off('SIGINT', onSigint),
  }
}

/**
 * Runs the selection, then reruns affected Scenarios whenever a Specification
 * or the configuration file changes. Each cycle is a normal persisted Test run.
 */
export async function runWatchCommand(
  args: RunCommandInput,
  options: WatchCommandOptions = {},
): Promise<number> {
  assertWatchCompatible(args)
  const root = options.root ?? process.cwd()
  const configurationPath = resolve(
    root,
    await resolveConfigFile(root, args.configPath),
  )
  const patterns = await specificationPatterns(args, root)
  const state: WatchState = {
    patterns,
    fingerprints: await specificationFingerprints(root, patterns),
    configurationFingerprint: await fileFingerprint(configurationPath),
    watcher: undefined,
    cycle: 0,
    stopping: false,
    stopController: new AbortController(),
  }
  const report = options.report ?? console.log
  const reportError = options.reportError ?? console.error
  const scheduler = createWatchScheduler({
    debounceMs: options.debounceMs ?? defaultDebounceMs,
    run: (batch) => runWatchCycle(context, batch),
    onError: (cause) => reportError(`WATCH ${errorMessage(cause)}`),
  })
  const context: WatchContext = {
    args,
    root,
    configurationPath,
    options,
    report,
    reportError,
    state,
    onChange: (change) => scheduler.notify(change),
    onWatchError: (error) => watchFailure.resolve(error),
  }
  const watchFailure = Promise.withResolvers<Error>()
  const stop = stopRequested(options)
  try {
    startWatching(context)
    report(
      `WATCH watching ${patterns.join(', ')} and ${relative(root, configurationPath)}. Press Ctrl-C to stop.`,
    )
    scheduler.notify({ kind: 'initial' })
    const failure: Error | void = await Promise.race([
      stop.requested,
      watchFailure.promise,
    ])
    state.stopping = true
    state.stopController.abort()
    const cancelledActiveRun = scheduler.active()
    state.watcher?.close()
    await scheduler.stop()
    if (failure) {
      reportError(
        `WATCH file watching failed: ${errorMessage(failure)}. Restart pickle run --watch.`,
      )
      return 1
    }
    report('WATCH stopped')
    return cancelledActiveRun ? 130 : 0
  } finally {
    state.watcher?.close()
    stop.dispose()
  }
}
