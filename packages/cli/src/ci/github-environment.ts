import { z } from 'zod'

export type Environment = Readonly<Record<string, string | undefined>>

export type ReadTextFile = (path: string) => Promise<string>

const defaultApiUrl = 'https://api.github.com'
const defaultServerUrl = 'https://github.com'

const optionalText = z
  .string()
  .optional()
  .transform((value) => (value?.trim() ? value.trim() : undefined))

const githubEnvironmentSchema = z.object({
  GITHUB_ACTIONS: optionalText,
  GITHUB_STEP_SUMMARY: optionalText,
  GITHUB_TOKEN: optionalText,
  GITHUB_REPOSITORY: optionalText,
  GITHUB_API_URL: optionalText,
  GITHUB_SERVER_URL: optionalText,
  GITHUB_RUN_ID: optionalText,
  GITHUB_RUN_ATTEMPT: optionalText,
  GITHUB_WORKFLOW: optionalText,
  GITHUB_JOB: optionalText,
  GITHUB_EVENT_NAME: optionalText,
  GITHUB_EVENT_PATH: optionalText,
})

const pullRequestEventSchema = z.object({
  pull_request: z
    .object({
      number: z.number().int().positive(),
      head: z
        .object({
          repo: z.object({ full_name: z.string() }).nullable().optional(),
        })
        .optional(),
    })
    .optional(),
  repository: z.object({ full_name: z.string() }).optional(),
})

export interface GitHubPullRequest {
  number: number
  /** Repository the pull request merges into. */
  baseRepository: string
  /** Repository of the head branch; undefined when the fork was deleted. */
  headRepository?: string
}

export interface GitHubContext {
  inActions: boolean
  stepSummaryPath?: string
  token?: string
  repository?: string
  apiUrl: string
  serverUrl: string
  runId?: string
  runAttempt?: string
  workflow?: string
  job?: string
  eventName?: string
  pullRequest?: GitHubPullRequest
}

const pullRequestEvents = new Set(['pull_request', 'pull_request_target'])

async function readEventJson(
  eventPath: string,
  readFile: ReadTextFile,
): Promise<z.core.util.JSONType | undefined> {
  try {
    return z.json().parse(JSON.parse(await readFile(eventPath)))
  } catch {
    return undefined
  }
}

async function readPullRequest(
  eventName: string | undefined,
  eventPath: string | undefined,
  repository: string | undefined,
  readFile: ReadTextFile,
): Promise<GitHubPullRequest | undefined> {
  if (!eventName || !pullRequestEvents.has(eventName) || !eventPath) {
    return undefined
  }
  const parsed = pullRequestEventSchema.safeParse(
    await readEventJson(eventPath, readFile),
  )
  const pullRequest = parsed.data?.pull_request
  const baseRepository = parsed.data?.repository?.full_name ?? repository
  if (!pullRequest || !baseRepository) return undefined
  return {
    number: pullRequest.number,
    baseRepository,
    headRepository: pullRequest.head?.repo?.full_name ?? undefined,
  }
}

/**
 * Decodes the GitHub Actions environment and, for pull request events, the
 * pull request number and repositories from the event file.
 */
export async function readGitHubContext(
  environment: Environment,
  readFile: ReadTextFile,
): Promise<GitHubContext> {
  const env = githubEnvironmentSchema.parse(environment)
  return {
    inActions: env.GITHUB_ACTIONS === 'true',
    stepSummaryPath: env.GITHUB_STEP_SUMMARY,
    token: env.GITHUB_TOKEN,
    repository: env.GITHUB_REPOSITORY,
    apiUrl: (env.GITHUB_API_URL ?? defaultApiUrl).replace(/\/+$/, ''),
    serverUrl: (env.GITHUB_SERVER_URL ?? defaultServerUrl).replace(/\/+$/, ''),
    runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT,
    workflow: env.GITHUB_WORKFLOW,
    job: env.GITHUB_JOB,
    eventName: env.GITHUB_EVENT_NAME,
    pullRequest: await readPullRequest(
      env.GITHUB_EVENT_NAME,
      env.GITHUB_EVENT_PATH,
      env.GITHUB_REPOSITORY,
      readFile,
    ),
  }
}

/** The Actions run page, which lists the run's uploaded artifacts. */
export function actionsRunUrl(context: GitHubContext): string | undefined {
  if (!context.repository || !context.runId) return undefined
  return `${context.serverUrl}/${context.repository}/actions/runs/${context.runId}`
}
