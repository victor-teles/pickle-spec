import { mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  DiagnosticEntry,
  ScenarioAttempt,
  TestArtifact,
  TestResult,
  TestStepResult,
} from '../execution/run-scenario'
import { finalScenarioAttempt } from '../execution/run-scenario'
import { publicTestResult } from './public/public-result-data'

/** Application log lines kept at the end of a failure trace. */
export const failureTraceLogLines = 20
const maxMessageLength = 2_000
const maxKeyLength = 120

/** Result states that get a failure trace. */
const tracedStates = new Set<TestResult['state']>([
  'failed',
  'infrastructure-error',
])

export interface FailureTrace {
  /** Unique within the run; also the directory name under `results/`. */
  key: string
  /** Path relative to the run directory, such as `results/<key>/trace.md`. */
  relativePath: string
  result: TestResult
  markdown: string
}

function safeSegment(value: string): string {
  return value
    .replaceAll(/[^A-Za-z0-9_-]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, maxKeyLength)
}

function baseKey(result: TestResult): string {
  const scenario =
    safeSegment(result.scenario.id ?? '') ||
    safeSegment(result.scenario.name.toLowerCase()) ||
    'scenario'
  const row = result.scenario.examplesRowId
    ? `-${safeSegment(result.scenario.examplesRowId)}`
    : ''
  const profile = safeSegment(result.executionTargetProfile.id) || 'profile'
  return `${scenario}${row}--${profile}`
}

function bounded(text: string): string {
  return text.length > maxMessageLength
    ? `${text.slice(0, maxMessageLength)}… (${text.length - maxMessageLength} more characters)`
    : text
}

/** A fenced block whose fence is longer than any backtick run in the text. */
function fenced(text: string, language = 'text'): string {
  const longest = Math.max(
    2,
    ...[...text.matchAll(/`+/g)].map((match) => match[0].length),
  )
  const fence = '`'.repeat(longest + 1)
  return `${fence}${language}\n${text}\n${fence}`
}

function inline(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim()
}

function stepLine(step: TestStepResult): string {
  return `${step.index + 1}. [${step.state}] ${inline(`${step.step.keyword.trim()} ${step.step.text}`)}`
}

function failureMessage(attempt: ScenarioAttempt): string | undefined {
  return (
    attempt.message ??
    attempt.steps.find((step) => step.state !== 'passed' && step.message)
      ?.message
  )
}

function executionLines(attempt: ScenarioAttempt): string[] {
  const lines: string[] = []
  const mode = [
    attempt.executionMode ? `mode \`${attempt.executionMode}\`` : undefined,
    attempt.cacheOutcome
      ? `Cache outcome \`${attempt.cacheOutcome}\``
      : undefined,
    attempt.inferenceCount !== undefined
      ? `${attempt.inferenceCount} model inferences`
      : undefined,
  ].filter(Boolean)
  if (mode.length > 0) lines.push(`- Execution: ${mode.join(', ')}`)
  const stop = attempt.replayStop
  if (stop) {
    const where =
      stop.stepIndex === undefined ? '' : ` at step ${stop.stepIndex + 1}`
    const handoff = stop.handoff ? `; hand-off \`${stop.handoff}\`` : ''
    lines.push(`- Replay stopped${where}: \`${stop.reason}\`${handoff}`)
  }
  if (attempt.cacheWrite) lines.push(`- Cache write: \`${attempt.cacheWrite}\``)
  if (attempt.cacheUncacheableReason) {
    lines.push(`- Not cacheable: \`${attempt.cacheUncacheableReason}\``)
  }
  if (attempt.failureKind) {
    lines.push(`- Failure kind: \`${attempt.failureKind}\``)
  }
  return lines
}

function stepSection(attempt: ScenarioAttempt): string[] {
  const lines = ['## Steps', '']
  if (attempt.steps.length === 0) lines.push('No step ran.')
  for (const step of attempt.steps) {
    lines.push(stepLine(step))
    if (step.message && step.state !== 'passed') {
      lines.push(`   ${inline(bounded(step.message))}`)
    }
  }
  const remaining = attempt.remainingOutcomeSteps ?? []
  if (remaining.length > 0) {
    lines.push('', 'Expected outcome steps that did not run:', '')
    for (const step of remaining) {
      lines.push(
        `${step.index + 1}. [not run] ${inline(`${step.keyword.trim()} ${step.text}`)}`,
      )
    }
  }
  return lines
}

function stepScreenshots(step: TestStepResult): TestArtifact[] {
  const actionScreenshots = step.resolvedActions.flatMap((action) => {
    const screenshots = action.evidence?.screenshots
    if (!screenshots) return []
    return [screenshots.after, screenshots.before].flatMap((screenshot) =>
      screenshot.state === 'available' ? [screenshot.artifact] : [],
    )
  })
  return [
    ...(step.artifacts ?? []).filter(
      (artifact) => artifact.kind === 'screenshot',
    ),
    ...actionScreenshots,
  ]
}

/** Screenshots of the first non-passing step, or else the last screenshot taken. */
function screenshotSection(attempt: ScenarioAttempt): string[] {
  const failed = attempt.steps.find((step) => step.state !== 'passed')
  const failedShots = failed ? stepScreenshots(failed) : []
  const lastShot = attempt.steps.flatMap(stepScreenshots).at(-1)
  const lines = ['## Screenshot', '']
  if (failed && failedShots.length > 0) {
    for (const artifact of new Set(failedShots.map(({ path }) => path))) {
      lines.push(`- Step ${failed.index + 1}: \`${artifact}\``)
    }
  } else if (lastShot) {
    lines.push(`- Last screenshot: \`${lastShot.path}\``)
  } else {
    lines.push('No screenshot was retained.')
  }
  return lines
}

function applicationLogLines(attempt: ScenarioAttempt): DiagnosticEntry[] {
  return [
    ...(attempt.diagnostics ?? []),
    ...attempt.steps.flatMap((step) => step.diagnostics ?? []),
  ]
    .filter((entry) => entry.origin === 'application')
    .toSorted((left, right) => left.occurredAt.localeCompare(right.occurredAt))
}

function logSection(attempt: ScenarioAttempt): string[] {
  const entries = applicationLogLines(attempt)
  const lines = [`## Application log (last ${failureTraceLogLines} lines)`, '']
  if (entries.length === 0) {
    const availability = attempt.applicationOutputAvailability
      ?.map((item) => `${item.stream}: ${item.state}`)
      .join(', ')
    lines.push(
      availability
        ? `No application output was recorded (${availability}).`
        : 'No application output was recorded.',
    )
    return lines
  }
  const tail = entries
    .slice(-failureTraceLogLines)
    .map((entry) => `[${entry.stream ?? entry.level}] ${entry.message}`)
  lines.push(fenced(tail.join('\n')))
  return lines
}

/**
 * Renders the Markdown failure trace of one Test result from its public
 * projection. It reads only recorded data: the run's persisted, redacted
 * evidence.
 */
export function renderFailureTrace(result: TestResult, runId: string): string {
  const projected = publicTestResult(result)
  const attempt = finalScenarioAttempt(projected)
  const earlier = projected.attempts
    .slice(0, -1)
    .map((item) => `${item.attempt}: ${item.state}`)
  const header = [
    `# Failure trace: ${inline(projected.scenario.name)}`,
    '',
    `- Result: \`${projected.state}\`${projected.flaky ? ' (flaky)' : ''}, attempt ${attempt.attempt} of ${projected.attempts.length}`,
    `- Specification: ${inline(projected.specification.name)} (\`${projected.specification.uri}\`)`,
    ...(projected.scenario.id
      ? [`- Scenario id: \`${projected.scenario.id}\``]
      : []),
    ...(projected.scenario.examplesRowId
      ? [`- Examples row: \`${projected.scenario.examplesRowId}\``]
      : []),
    `- Execution target profile: \`${projected.executionTargetProfile.id}\``,
    `- Test run: \`${runId}\``,
    ...(earlier.length > 0
      ? [`- Earlier attempts: ${earlier.join(', ')}`]
      : []),
    ...(attempt.session
      ? [
          `- Session: \`${attempt.session.name}\` (${attempt.session.role}, ${attempt.session.outcome})`,
        ]
      : []),
    ...executionLines(attempt),
  ]
  const message = failureMessage(attempt)
  return [
    ...header,
    '',
    '## Error',
    '',
    message ? fenced(bounded(message)) : 'No error message was recorded.',
    '',
    ...stepSection(attempt),
    '',
    ...screenshotSection(attempt),
    '',
    ...logSection(attempt),
    '',
  ].join('\n')
}

/** Failure traces of every failed or infrastructure-error result, in result order. */
export function failureTraces(manifest: {
  id: string
  results: readonly TestResult[]
}): FailureTrace[] {
  const used = new Set<string>()
  const traces: FailureTrace[] = []
  for (const result of manifest.results) {
    if (!tracedStates.has(result.state)) continue
    const base = baseKey(result)
    let key = base
    for (let suffix = 2; used.has(key); suffix += 1) key = `${base}-${suffix}`
    used.add(key)
    traces.push({
      key,
      relativePath: join('results', key, 'trace.md'),
      result,
      markdown: renderFailureTrace(result, manifest.id),
    })
  }
  return traces
}

/** Replaces the run's `results/` traces with those of the given manifest. */
export async function writeFailureTraces(
  runDirectory: string,
  manifest: { id: string; results: readonly TestResult[] },
): Promise<void> {
  await rm(join(runDirectory, 'results'), { recursive: true, force: true })
  for (const trace of failureTraces(manifest)) {
    const path = join(runDirectory, trace.relativePath)
    await mkdir(dirname(path), { recursive: true })
    await Bun.write(path, trace.markdown)
  }
}
