import type { ExplorationFinding, RunEvent } from '@pickle-spec/runner'
import type { ExploreCommandInput } from '../command-inputs'
import { loadConfigWithStoredSecrets } from '../configuration/secrets'
import {
  type ExplorationRunOutcome,
  runExplorationRun,
} from './exploration-run'

export interface ExploreCommandOutput {
  write(line: string): void
}

const consoleOutput: ExploreCommandOutput = {
  write: (line) => console.log(line),
}

function progressLine(event: RunEvent): string | undefined {
  if (
    event.type === 'scenario-started' &&
    event.scenario.id?.startsWith('explore-')
  ) {
    return ` Exploring       ${event.scenario.name}`
  }
  if (event.type !== 'step-finished') return undefined
  const mark = event.result.state === 'passed' ? '✓' : '↓'
  const detail = event.result.message ? `  ${event.result.message}` : ''
  return `   ${mark} ${event.result.step.text}${detail}`
}

function findingLines(findings: readonly ExplorationFinding[]): string[] {
  if (findings.length === 0) return [' Findings        none']
  return [
    ` Findings        ${findings.length} (unconfirmed)`,
    ...findings.flatMap((finding) => [
      `   ${finding.id} [${finding.severity}] ${finding.title}`,
      `      Expected  ${finding.expected}`,
      `      Actual    ${finding.actual}`,
    ]),
  ]
}

function summaryLines(outcome: ExplorationRunOutcome): string[] {
  const record = outcome.record
  return [
    '',
    ...(record ? findingLines(record.findings) : []),
    ` Model calls     ${outcome.inferenceCount}`,
    ...(record ? [` Stopped         ${record.stopReason}`] : []),
    ...(record?.changedSince
      ? [
          ` Focus hint      ${record.changedSince.pathCount} changed path${record.changedSince.pathCount === 1 ? '' : 's'} since ${record.changedSince.ref}`,
        ]
      : []),
    ` Test run        ${outcome.runId}`,
    ' Next            pickle studio → Runs → this run → Findings',
    '                 to propose a Specification for each finding.',
    '                 Nothing was written to the project.',
  ]
}

/** Exit codes: 0 explored (findings or not), 1 could not explore, 130 interrupted. */
function exitCodeFor(
  outcome: ExplorationRunOutcome,
  interrupted: boolean,
): number {
  if (interrupted) return 130
  if (outcome.problem) return 1
  return 0
}

/**
 * `pickle explore`: drives the application with the model and records
 * findings as a persisted Test run. It writes nothing to the project.
 */
export async function runExploreCommand(
  input: ExploreCommandInput,
  output: ExploreCommandOutput = consoleOutput,
): Promise<number> {
  const config = await loadConfigWithStoredSecrets(input.configPath)
  const controller = new AbortController()
  const onSigint = () => controller.abort()
  process.on('SIGINT', onSigint)
  try {
    const outcome = await runExplorationRun({
      root: process.cwd(),
      config,
      goal: input.goal,
      profileId: input.profile,
      session: input.session,
      maxSteps: input.maxSteps,
      timeoutMs: input.timeoutMs,
      allowRemote: input.allowRemote,
      changedSince: input.changedSince,
      headed: input.headed,
      extensionsPath: input.extensionsPath,
      signal: controller.signal,
      onEvent(event) {
        const line = progressLine(event)
        if (line) output.write(line)
      },
    })
    if (outcome.problem) output.write(` ${outcome.problem}`)
    for (const line of summaryLines(outcome)) output.write(line)
    return exitCodeFor(outcome, controller.signal.aborted)
  } finally {
    process.off('SIGINT', onSigint)
  }
}
