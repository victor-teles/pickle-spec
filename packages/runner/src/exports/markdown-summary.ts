import type {
  ScenarioAttempt,
  TestResult,
  TestResultState,
} from '../execution/run-scenario'
import { finalScenarioAttempt } from '../execution/run-scenario'
import type { CacheOutcome } from '../execution-cache/execution-cache'
import type { TestRunManifest } from '../results/test-run-store'

export interface MarkdownSummaryOptions {
  /** Link to the HTML report and run archive, for example the CI run page. */
  reportUrl?: string
  /** Heading text. Defaults to "Pickle Spec". */
  title?: string
  /** Most failure entries to list. Defaults to 20. */
  maxFailures?: number
  /** Longest summary in characters. Defaults to 60,000. */
  maxLength?: number
  /** Removes secret values. Applied to untrusted text and the whole summary. */
  redact?: (text: string) => string
}

const defaultMaxFailures = 20
const defaultMaxLength = 60_000
const messageLineLimit = 20
const messageCharacterLimit = 2_000
const shortMessageCharacterLimit = 200

const stateLabels: Record<TestResultState, string> = {
  failed: 'failed',
  'infrastructure-error': 'infrastructure error',
  passed: 'passed',
  skipped: 'skipped',
  cancelled: 'cancelled',
}

const cacheOutcomeOrder: readonly CacheOutcome[] = [
  'hit',
  'partial-hit',
  'miss',
  'refresh',
  'fallback',
  'uncacheable',
]

type Redact = (text: string) => string

interface SummaryContext {
  manifest: TestRunManifest
  redact: Redact
  multipleProfiles: boolean
}

interface FailureRender {
  messageLimit: number
}

/** Escapes untrusted text for Markdown prose so it renders as plain text. */
export function escapeMarkdownText(value: string): string {
  return value
    .replaceAll(/\r?\n|\r/g, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll(/[\\`*_[\]|~!]/g, (character) => `\\${character}`)
    .replaceAll(/([@#])/g, '$1​')
}

function longestBacktickRun(value: string): number {
  let longest = 0
  for (const match of value.matchAll(/`+/g)) {
    longest = Math.max(longest, match[0].length)
  }
  return longest
}

/** Renders untrusted text as one inline code span that it cannot close. */
export function markdownInlineCode(value: string): string {
  const content = value.replaceAll(/\r?\n|\r/g, ' ')
  const fence = '`'.repeat(longestBacktickRun(content) + 1)
  const padded =
    content.startsWith('`') || content.endsWith('`') ? ` ${content} ` : content
  return `${fence}${padded}${fence}`
}

/** Renders untrusted text in a fenced block longer than any backtick run. */
export function markdownCodeBlock(value: string): string {
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(value) + 1))
  return `${fence}text\n${value}\n${fence}`
}

function count(
  results: readonly TestResult[],
  predicate: (result: TestResult) => boolean,
): number {
  return results.filter(predicate).length
}

function durationLabel(manifest: TestRunManifest): string | undefined {
  if (!manifest.finishedAt) return undefined
  const durationMs =
    Date.parse(manifest.finishedAt) - Date.parse(manifest.startedAt)
  if (!Number.isFinite(durationMs) || durationMs < 0) return undefined
  if (durationMs < 1_000) return `${Math.round(durationMs)}ms`
  return `${(durationMs / 1_000).toFixed(2)}s`
}

function headerLines(context: SummaryContext, title: string): string[] {
  const { manifest, redact } = context
  const details = [
    `Test run ${markdownInlineCode(redact(manifest.id))}`,
    manifest.applicationRevision
      ? `application revision ${markdownInlineCode(redact(manifest.applicationRevision))}`
      : undefined,
    manifest.shard
      ? `shard ${manifest.shard.index} of ${manifest.shard.total}`
      : undefined,
    durationLabel(manifest) ? `duration ${durationLabel(manifest)}` : undefined,
  ].filter((detail) => detail !== undefined)
  const lines = [
    `## ${escapeMarkdownText(redact(title))}: ${stateLabels[manifest.state]}`,
    '',
    details.join(' · '),
  ]
  if (manifest.mergedFrom) {
    const sources = manifest.mergedFrom
      .map((id) => markdownInlineCode(redact(id)))
      .join(', ')
    lines.push(
      '',
      `Merged from ${manifest.mergedFrom.length} Test runs: ${sources}`,
    )
  }
  return lines
}

function countsTable(results: readonly TestResult[]): string[] {
  const byState = (state: TestResultState) =>
    count(results, (result) => result.state === state)
  const flaky = count(results, (result) => result.flaky === true)
  return [
    '| Test results | Failed | Infrastructure errors | Passed | Skipped | Cancelled | Flaky |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    `| ${results.length} | ${byState('failed')} | ${byState('infrastructure-error')} | ${byState('passed')} | ${byState('skipped')} | ${byState('cancelled')} | ${flaky} |`,
  ]
}

function executionLines(results: readonly TestResult[]): string[] {
  const attempts = results.map(finalScenarioAttempt)
  const total = results.length
  const tally = (predicate: (attempt: ScenarioAttempt) => boolean) =>
    attempts.filter(predicate).length
  const inferences = attempts.reduce(
    (sum, attempt) => sum + (attempt.inferenceCount ?? 0),
    0,
  )
  const outcomes = cacheOutcomeOrder
    .map(
      (outcome) =>
        `${outcome} ${tally((attempt) => attempt.cacheOutcome === outcome)}`,
    )
    .join(', ')
  return [
    '### Execution',
    '',
    `- Replay: ${tally((attempt) => attempt.executionMode === 'replay')} of ${total} Test results`,
    `- Adaptive mode: ${tally((attempt) => attempt.executionMode === 'adaptive')} of ${total} Test results`,
    `- Inference count: ${inferences}`,
    `- Cache outcomes: ${outcomes}`,
    `- Cache misses: ${tally((attempt) => attempt.failureKind === 'cache-miss')} of ${total} Test results`,
  ]
}

function failureKindLabel(result: TestResult): string {
  if (result.state === 'infrastructure-error') return 'infrastructure error'
  if (finalScenarioAttempt(result).failureKind === 'cache-miss') {
    return 'cache miss (fill the Execution cache in Adaptive mode)'
  }
  if (finalScenarioAttempt(result).failureKind === 'budget-exceeded') {
    return 'model budget exceeded (raise the budget or simplify the Scenario)'
  }
  return 'application failure'
}

function shortenedMessage(message: string, limit: number): string {
  const lines = message.split(/\r?\n/)
  let text = lines.slice(0, messageLineLimit).join('\n')
  let shortened = lines.length > messageLineLimit
  if (text.length > limit) {
    text = text.slice(0, limit)
    shortened = true
  }
  return shortened ? `${text}\n…` : text
}

function failingStep(attempt: ScenarioAttempt): string | undefined {
  const step = attempt.steps.find(
    (candidate) =>
      candidate.state !== 'passed' && candidate.state !== 'skipped',
  )
  return step ? `${step.step.keyword} ${step.step.text}` : undefined
}

function failureEntry(
  result: TestResult,
  context: SummaryContext,
  render: FailureRender,
): string {
  const { redact } = context
  const attempt = finalScenarioAttempt(result)
  const lines = [
    `#### ${stateLabels[result.state]}: ${escapeMarkdownText(redact(result.scenario.name))}`,
    '',
    `- Specification: ${escapeMarkdownText(redact(result.specification.name))} (${markdownInlineCode(redact(result.specification.uri))})`,
  ]
  if (context.multipleProfiles) {
    lines.push(
      `- Profile: ${markdownInlineCode(redact(result.executionTargetProfile.id))}`,
    )
  }
  lines.push(`- Failure kind: ${failureKindLabel(result)}`)
  const execution = [
    attempt.cacheOutcome ? `Cache outcome: ${attempt.cacheOutcome}` : undefined,
    attempt.inferenceCount === undefined
      ? undefined
      : `Inference count: ${attempt.inferenceCount}`,
    `Attempts: ${result.attempts.length}`,
  ].filter((detail) => detail !== undefined)
  lines.push(`- ${execution.join(' · ')}`)
  const step = failingStep(attempt)
  if (step) lines.push(`- Failing step: ${markdownInlineCode(redact(step))}`)
  if (attempt.message) {
    lines.push(
      '',
      markdownCodeBlock(
        redact(shortenedMessage(attempt.message, render.messageLimit)),
      ),
    )
  }
  return lines.join('\n')
}

function failureResults(results: readonly TestResult[]): TestResult[] {
  const failed = results.filter((result) => result.state === 'failed')
  const infrastructure = results.filter(
    (result) => result.state === 'infrastructure-error',
  )
  return [...failed, ...infrastructure]
}

function failureSection(
  failures: readonly TestResult[],
  shown: number,
  context: SummaryContext,
  render: FailureRender,
): string[] {
  if (failures.length === 0) return []
  const entries = failures
    .slice(0, shown)
    .map((result) => failureEntry(result, context, render))
  const lines = [
    `### Failures and infrastructure errors (${failures.length})`,
    '',
    entries.join('\n\n'),
  ]
  const hidden = failures.length - Math.min(shown, failures.length)
  if (hidden > 0) lines.push('', `_and ${hidden} more_`)
  return lines
}

/** Returns a normalized http(s) URL, or undefined for anything else. */
function linkableUrl(value: string | undefined): string | undefined {
  if (!value || !URL.canParse(value)) return undefined
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  return url.href.replaceAll('<', '%3C').replaceAll('>', '%3E')
}

function footerLines(context: SummaryContext, reportUrl?: string): string[] {
  const id = context.redact(context.manifest.id)
  const lines = ['---', '']
  const link = linkableUrl(reportUrl && context.redact(reportUrl))
  if (link) {
    lines.push(`[HTML report and run archive](<${link}>)`, '')
  }
  lines.push(
    `Inspect locally: ${markdownInlineCode('pickle import <archive>')}, then ${markdownInlineCode(`pickle run --rerun ${id} --failures`)}`,
  )
  return lines
}

function profileCount(results: readonly TestResult[]): number {
  return new Set(results.map((result) => result.executionTargetProfile.id)).size
}

/**
 * Formats a Test run as a Markdown summary for a CI job summary or a pull
 * request comment. Every Specification, Scenario, step, and message string is
 * escaped or fenced so it renders as inert text.
 */
export function formatMarkdownSummary(
  manifest: TestRunManifest,
  options: MarkdownSummaryOptions = {},
): string {
  const redact = options.redact ?? ((text: string) => text)
  const maxLength = options.maxLength ?? defaultMaxLength
  const context: SummaryContext = {
    manifest,
    redact,
    multipleProfiles: profileCount(manifest.results) > 1,
  }
  const failures = failureResults(manifest.results)
  const render = (shown: number, messageLimit: number): string =>
    `${redact(
      [
        ...headerLines(context, options.title ?? 'Pickle Spec'),
        '',
        ...countsTable(manifest.results),
        '',
        ...executionLines(manifest.results),
        '',
        ...failureSection(failures, shown, context, { messageLimit }),
        ...(failures.length > 0 ? [''] : []),
        ...footerLines(context, options.reportUrl),
      ].join('\n'),
    )}\n`
  const shownMax = Math.min(
    options.maxFailures ?? defaultMaxFailures,
    failures.length,
  )
  for (const messageLimit of [
    messageCharacterLimit,
    shortMessageCharacterLimit,
  ]) {
    for (let shown = shownMax; shown >= 1; shown -= 1) {
      const summary = render(shown, messageLimit)
      if (summary.length <= maxLength) return summary
    }
  }
  return render(0, shortMessageCharacterLimit)
}
