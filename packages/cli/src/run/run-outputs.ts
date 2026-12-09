import {
  openTestRunStore,
  publishTestRunExports,
  type TestRunExportOutcome,
  type TestRunExportRequest,
} from '@pickle-spec/runner'
import { loadConfig, type PickleConfig } from '../configuration/config'
import { createSecretRedactor, projectSecretValues } from '../mcp/mcp-redaction'

export type TextRedactor = (text: string) => string

export interface RunOutputOptions {
  outputs?: readonly TestRunExportRequest[]
  force?: boolean
  allArtifacts?: boolean
}

type FinalizeEvidenceOptions = {
  includeEmptyRun?: boolean
  redact?: TextRedactor
}

/**
 * Builds the output-side redactor for text outputs such as the Markdown
 * summary, from the project's secret values and the given extra values.
 */
export function outputRedactor(
  config?: PickleConfig,
  extraValues: readonly (string | undefined)[] = [],
  environment: Readonly<Record<string, string | undefined>> = process.env,
): TextRedactor {
  const values = [
    ...projectSecretValues(config, environment),
    ...extraValues.flatMap((value) => (value ? [value] : [])),
  ]
  const redactor = createSecretRedactor(() => values)
  return (text) => redactor.text(text)
}

/** Loads the project configuration for redaction; undefined when it fails. */
export async function loadConfigBestEffort(
  configPath?: string,
): Promise<PickleConfig | undefined> {
  try {
    return await loadConfig(configPath)
  } catch {
    return undefined
  }
}

export async function writeRunOutputs(
  options: RunOutputOptions,
  root: string,
  runId: string,
  redact?: TextRedactor,
): Promise<TestRunExportOutcome[]> {
  return publishTestRunExports({
    root,
    runId,
    outputs: options.outputs ?? [],
    force: options.force,
    htmlArtifacts: options.allArtifacts ? 'all' : 'failures',
    redact,
  })
}

export async function finalizeMaterializedEvidence(
  options: RunOutputOptions,
  root: string,
  runId: string,
  finalizeOptions: FinalizeEvidenceOptions = {},
): Promise<TestRunExportOutcome[]> {
  const persisted = await openTestRunStore({ root }).open(runId)
  const events = await persisted.events()
  if (
    !finalizeOptions.includeEmptyRun &&
    !events.some((event) => event.type === 'scenario-finished')
  ) {
    return []
  }
  await persisted.materialize()
  return writeRunOutputs(options, root, runId, finalizeOptions.redact)
}

export function reportTestRunExportOutcomes(
  outcomes: readonly TestRunExportOutcome[],
  write: (line: string) => void,
): void {
  for (const outcome of outcomes) {
    if (outcome.status === 'succeeded') {
      write(`OUTPUT succeeded ${outcome.format}=${outcome.path}`)
    } else {
      write(
        `OUTPUT failed ${outcome.format}=${outcome.path}: ${outcome.message}`,
      )
    }
  }
}

export function testRunExportFailed(
  outcomes: readonly TestRunExportOutcome[],
): boolean {
  return outcomes.some(({ status }) => status === 'failed')
}
