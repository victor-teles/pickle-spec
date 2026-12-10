import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  formatMarkdownSummary,
  openTestRunStore,
  resolveLocalProjectStorage,
  type TestRunManifest,
  testRunManifestSchema,
} from '@pickle-spec/runner'
import cliPackage from '../../package.json' with { type: 'json' }
import type { ReportCommandInput } from '../command-inputs'
import type { PickleConfig } from '../configuration/config'
import { loadConfigBestEffort, outputRedactor } from '../run/run-outputs'
import {
  createGitHubCommentClient,
  type FetchFunction,
  type GitHubCommentOutcome,
  gitHubCommentLimit,
} from './github-api'
import {
  actionsRunUrl,
  type Environment,
  type GitHubContext,
  type ReadTextFile,
  readGitHubContext,
} from './github-environment'

export interface ReportDependencies {
  fetch: FetchFunction
  env: Environment
  readFile: ReadTextFile
  appendFile: (path: string, text: string) => Promise<void>
  /** Writes text to standard output as is. */
  stdout: (text: string) => void
  /** Writes one line to standard error. */
  stderr: (line: string) => void
  loadRun: (runId?: string) => Promise<TestRunManifest>
  loadConfig: (configPath?: string) => Promise<PickleConfig | undefined>
}

/** Leaves room for the marker line inside GitHub's comment limit. */
const summaryMaxLength = gitHubCommentLimit - 1_024

async function latestFinishedRunId(root: string): Promise<string> {
  // Exploration runs are not suite results; report the latest suite run.
  const finished = (await openTestRunStore({ root }).list()).filter(
    (summary) => summary.finishedAt !== undefined && !summary.exploration,
  )
  const latest = finished.toSorted(
    (left, right) =>
      Date.parse(right.finishedAt ?? '') - Date.parse(left.finishedAt ?? ''),
  )[0]
  if (!latest) {
    throw new Error(
      'No finished Test run to report. Run pickle run first or pass a run ID.',
    )
  }
  return latest.id
}

/** Reads a finalized Test run from local history without changing it. */
export async function loadFinishedRun(
  root: string,
  runId?: string,
): Promise<TestRunManifest> {
  const id = runId ?? (await latestFinishedRunId(root))
  const manifestFile = Bun.file(
    join(resolveLocalProjectStorage(root).runsDirectory, id, 'manifest.json'),
  )
  if (!(await manifestFile.exists())) {
    throw new Error(`Unknown test run "${id}"`)
  }
  const manifest = testRunManifestSchema.parse(await manifestFile.json())
  if (!manifest.finishedAt) {
    throw new Error(`Test run "${id}" must be finalized before it is reported`)
  }
  return manifest
}

function commentKey(
  input: ReportCommandInput,
  context: GitHubContext,
  manifest: TestRunManifest,
): string {
  const base =
    input.commentKey ??
    [context.workflow, context.job].filter(Boolean).join('/')
  const shard = manifest.shard
    ? `/shard-${manifest.shard.index}-of-${manifest.shard.total}`
    : ''
  const key = `${base || 'pickle'}${input.commentKey ? '' : shard}`
  // Keep the key inside one HTML comment.
  return key.replaceAll(/[<>\r\n]/g, '').replaceAll(/-{2,}/g, '-')
}

/** The hidden first line that identifies this report's comment. */
export function commentMarker(key: string): string {
  return `<!-- pickle-spec-report:${key} -->`
}

function commentSkipReason(context: GitHubContext): string | undefined {
  if (!context.inActions) return 'not running in GitHub Actions'
  const pullRequest = context.pullRequest
  if (!pullRequest) {
    return `no pull request for the ${context.eventName ?? 'current'} event`
  }
  if (!context.token) return 'GITHUB_TOKEN is not set'
  if (pullRequest.headRepository !== pullRequest.baseRepository) {
    return 'pull request comes from a fork'
  }
  return undefined
}

function reportCommentOutcome(
  outcome: GitHubCommentOutcome,
  deps: ReportDependencies,
): void {
  switch (outcome.status) {
    case 'created':
    case 'updated':
      deps.stderr(`GITHUB comment ${outcome.status} ${outcome.comment.url}`)
      return
    case 'skipped':
      deps.stderr(
        `GITHUB comment skipped: no permission to comment (${outcome.message})`,
      )
      return
    case 'failed':
      deps.stdout(
        `::warning::Pickle Spec could not update the PR comment: ${outcome.message}\n`,
      )
  }
}

async function postComment(
  input: ReportCommandInput,
  context: GitHubContext,
  manifest: TestRunManifest,
  markdown: string,
  deps: ReportDependencies & { redact: (text: string) => string },
): Promise<void> {
  const skipReason = commentSkipReason(context)
  const pullRequest = context.pullRequest
  if (skipReason || !pullRequest || !context.token) {
    deps.stderr(`GITHUB comment skipped: ${skipReason ?? 'no pull request'}`)
    return
  }
  const marker = commentMarker(
    deps.redact(commentKey(input, context, manifest)),
  )
  const client = createGitHubCommentClient({
    fetch: deps.fetch,
    apiUrl: context.apiUrl,
    repository: pullRequest.baseRepository,
    token: context.token,
    userAgent: `pickle-spec/${cliPackage.version}`,
    redact: deps.redact,
  })
  reportCommentOutcome(
    await client.upsertComment(
      pullRequest.number,
      marker,
      `${marker}\n${markdown}`,
    ),
    deps,
  )
}

async function writeSummary(
  context: GitHubContext,
  markdown: string,
  deps: ReportDependencies,
): Promise<void> {
  if (!context.stepSummaryPath) {
    deps.stdout(markdown)
    return
  }
  try {
    await deps.appendFile(context.stepSummaryPath, `${markdown}\n`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`Could not write the GitHub job summary: ${reason}`, {
      cause: error,
    })
  }
}

/**
 * Reports a finished Test run to GitHub: appends the Markdown summary to the
 * job summary and, with `--comment`, keeps one pull request comment per key.
 * The comment never fails the job; only an unknown run or an unwritable job
 * summary does.
 */
export async function runReportCommand(
  input: ReportCommandInput,
  deps: ReportDependencies = defaultReportDependencies(process.cwd()),
): Promise<number> {
  const manifest = await deps.loadRun(input.runId)
  const context = await readGitHubContext(deps.env, deps.readFile)
  const redact = outputRedactor(
    await deps.loadConfig(input.configPath),
    [context.token],
    deps.env,
  )
  const markdown = formatMarkdownSummary(manifest, {
    reportUrl: input.reportUrl ?? actionsRunUrl(context),
    redact,
    maxLength: summaryMaxLength,
  })
  await writeSummary(context, markdown, deps)
  if (input.comment) {
    await postComment(input, context, manifest, markdown, { ...deps, redact })
  }
  return 0
}

export function defaultReportDependencies(root: string): ReportDependencies {
  return {
    fetch: (url, init) => fetch(url, init),
    env: process.env,
    readFile: (path) => readFile(path, 'utf8'),
    appendFile: (path, text) => appendFile(path, text, 'utf8'),
    stdout: (text) => process.stdout.write(text),
    stderr: (line) => console.error(line),
    loadRun: (runId) => loadFinishedRun(root, runId),
    loadConfig: loadConfigBestEffort,
  }
}
