import { join } from 'node:path'
import {
  openTestRunStore,
  resolveLocalProjectStorage,
  type TestResult,
} from '@pickle-spec/runner'
import cliPackage from '../../package.json' with { type: 'json' }
import type { RunCommandInput } from '../command-inputs'
import type { PickleConfig } from '../configuration/config'
import { loadConfigWithStoredSecrets } from '../configuration/secrets'
import {
  commandErrorFrom,
  withRecoveryFailure,
} from '../terminal/command-error'
import { narrowRunInput } from './change-aware-selection'
import { startProjectRun } from './execute-run'
import type { ProjectRunOptions } from './project-run/types'
import {
  finalizeMaterializedEvidence,
  outputRedactor,
  reportTestRunExportOutcomes,
  testRunExportFailed,
  writeRunOutputs,
} from './run-outputs'
import { nextStepLines } from './run-report'
import { createRunReporter, terminalReporterCapabilities } from './run-reporter'
import {
  assertStepModeAvailable,
  createStepPrompter,
  type StepPrompter,
  stepModeRunInput,
} from './step-mode'
import {
  createRunReportingSession,
  type RunReportingSession,
} from './run-reporting-session'
import { evaluateTestRunExitStatus } from './test-run-exit-status'

type RunRecovery = { commandError: Error; exitCode?: number }

/** Run command input plus the Specification files a watch cycle narrows to. */
export type RunCycleInput = RunCommandInput &
  Pick<ProjectRunOptions, 'specificationUris'> & {
    /** Cancels this cycle, including before the Test run starts. */
    signal?: AbortSignal
  }

export interface RunCycleOutcome {
  exitCode: number
  runId?: string
  results: TestResult[]
}

const dayMs = 24 * 60 * 60 * 1000

interface RunCommandState {
  startedRunId?: string
  outputsWritten: boolean
}

interface RunCommandContext {
  args: RunCycleInput
  config: PickleConfig
  root: string
  controller: AbortController
  reporting: RunReportingSession
  startedAt: number
  state: RunCommandState
  stepPrompter?: StepPrompter
}

async function executeRunCommand(
  context: RunCommandContext,
): Promise<RunCycleOutcome> {
  const runState = context.state
  const started = await startProjectRun({
    root: context.root,
    config: context.config,
    options: context.args,
    signal: context.controller.signal,
    onEvent: (...args) => context.reporting.event(...args),
    onSchedule: (...args) => context.reporting.prepare(...args),
    onResult: (...args) => context.reporting.complete(...args),
    stepGate: context.stepPrompter?.gate,
  })
  runState.startedRunId = started.id
  context.reporting.start()
  const { runs, warnings } = await started.done
  const store = openTestRunStore({ root: context.root })
  const outputOutcomes = await writeRunOutputs(
    context.args,
    context.root,
    started.id,
    outputRedactor(context.config),
  )
  runState.outputsWritten = true
  reportTestRunExportOutcomes(outputOutcomes, console.error)
  const retention = await store.applyRetention({
    maxAgeMs: context.config.retention?.days
      ? context.config.retention.days * dayMs
      : undefined,
    maxBytes: context.config.retention?.maxBytes,
  })
  if (context.config.retention?.days || context.config.retention?.maxBytes) {
    console.error(
      `RETENTION removed ${retention.removed.length} Test runs (${retention.beforeBytes} → ${retention.afterBytes} bytes)${retention.removed.length > 0 ? `: ${retention.removed.join(', ')}` : ''}`,
    )
  }
  const exitStatus = evaluateTestRunExitStatus(
    runs.map(({ result }) => result),
    { interrupted: context.controller.signal.aborted },
  )
  context.reporting.finish(
    runs,
    performance.now() - context.startedAt,
    exitStatus,
  )
  const reporterFailure = context.reporting.failure()
  if (reporterFailure) throw reporterFailure.error
  for (const warning of warnings ?? []) console.error(`WARN ${warning}`)
  if (context.args.reporter !== 'ndjson') {
    const failureTraces = join(
      resolveLocalProjectStorage(context.root).runsDirectory,
      started.id,
      'results',
    )
    for (const line of nextStepLines(started.id, exitStatus, failureTraces)) {
      console.log(line)
    }
  }
  return {
    exitCode: testRunExportFailed(outputOutcomes) ? 2 : exitStatus.exitCode,
    runId: started.id,
    results: runs.map(({ result }) => result),
  }
}

async function recoverMaterializedEvidence(
  context: RunCommandContext,
  cause: Error,
  message: string,
  includeEmptyRun = false,
): Promise<Error> {
  const runState = context.state
  const runId = runState.startedRunId
  if (!runId || runState.outputsWritten) return cause
  try {
    const outcomes = await finalizeMaterializedEvidence(
      context.args,
      context.root,
      runId,
      { includeEmptyRun, redact: outputRedactor(context.config) },
    )
    reportTestRunExportOutcomes(outcomes, console.error)
    runState.outputsWritten = true
    return cause
  } catch (recoveryError) {
    return withRecoveryFailure(cause, message, recoveryError)
  }
}

function isInterruptedRun(cause: unknown, context: RunCommandContext): boolean {
  return (
    context.controller.signal.aborted &&
    cause instanceof Error &&
    cause.name === 'AbortError'
  )
}

async function recoverInterruptedRun(
  context: RunCommandContext,
  cause: Error,
): Promise<RunRecovery> {
  if (!isInterruptedRun(cause, context)) return { commandError: cause }
  let recoveredError = await recoverMaterializedEvidence(
    context,
    cause,
    'Failed to finalize interrupted evidence',
    true,
  )
  const exitStatus = evaluateTestRunExitStatus([], { interrupted: true })
  context.reporting.finish(
    [],
    performance.now() - context.startedAt,
    exitStatus,
  )
  const reporterFailure = context.reporting.failure()
  if (reporterFailure) {
    recoveredError = withRecoveryFailure(
      recoveredError,
      'Failed to render interrupted summary',
      reporterFailure.error,
    )
  } else if (context.state.outputsWritten) {
    return { commandError: recoveredError, exitCode: 130 }
  }
  return { commandError: recoveredError }
}

async function recoverRunCommand(
  context: RunCommandContext,
  cause: Error,
): Promise<RunCycleOutcome> {
  const interrupted = await recoverInterruptedRun(context, cause)
  if (interrupted.exitCode !== undefined) {
    return {
      exitCode: interrupted.exitCode,
      runId: context.state.startedRunId,
      results: [],
    }
  }
  let commandError = await recoverMaterializedEvidence(
    context,
    interrupted.commandError,
    'Failed to finalize materialized evidence',
  )
  const reporterFailure = context.reporting.fail(
    commandError,
    performance.now() - context.startedAt,
  )
  if (reporterFailure) {
    commandError = withRecoveryFailure(
      commandError,
      'Failed to restore reporter output',
      reporterFailure.error,
    )
  }
  throw commandError
}

/**
 * Runs one persisted Test run with terminal reporting. Ctrl-C cancels the
 * active run through its abort controller.
 */
export async function runCycle(input: RunCycleInput): Promise<RunCycleOutcome> {
  assertStepModeAvailable(input, {
    interactive: process.stdin.isTTY,
    env: process.env,
  })
  const config = await loadConfigWithStoredSecrets(input.configPath)
  if (input.signal?.aborted) return { exitCode: 130, results: [] }
  const root = process.cwd()
  const narrowed = await narrowRunInput(input, config, root)
  if (narrowed.kind === 'nothing') {
    console.error(narrowed.message)
    return { exitCode: 0, results: [] }
  }
  for (const reason of narrowed.reasons) console.error(reason)
  const args = stepModeRunInput(narrowed.args)
  const controller = new AbortController()
  const onSigint = () => controller.abort()
  args.signal?.addEventListener('abort', onSigint, { once: true })
  const terminal = terminalReporterCapabilities(
    process.stdout.isTTY,
    process.stdout.columns,
    process.env.NO_COLOR,
    process.env.TERM,
  )
  const reporter = createRunReporter(args.reporter ?? 'default', {
    projectRoot: root,
    version: cliPackage.version,
    ...terminal,
    // Step prompts would be redrawn over by the live progress region.
    interactive: terminal.interactive && !args.step,
  })
  const reporting = createRunReportingSession(reporter)
  const onResize = () => reporting.refresh()
  const startedAt = performance.now()
  const context: RunCommandContext = {
    args,
    config,
    root,
    controller,
    reporting,
    startedAt,
    state: { outputsWritten: false },
    stepPrompter: args.step
      ? createStepPrompter({
          input: process.stdin,
          output: process.stderr,
          onAbort: onSigint,
        })
      : undefined,
  }
  process.on('SIGINT', onSigint)
  if (process.stdout.isTTY) process.on('SIGWINCH', onResize)
  try {
    return await executeRunCommand(context)
  } catch (error) {
    return recoverRunCommand(context, commandErrorFrom(error))
  } finally {
    context.stepPrompter?.close()
    args.signal?.removeEventListener('abort', onSigint)
    process.off('SIGINT', onSigint)
    process.off('SIGWINCH', onResize)
  }
}

export async function runCommand(args: RunCommandInput): Promise<number> {
  return (await runCycle(args)).exitCode
}
