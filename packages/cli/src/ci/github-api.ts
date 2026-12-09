import { z } from 'zod'

export type FetchFunction = (
  input: string,
  init: RequestInit,
) => Promise<Response>

export interface GitHubCommentClientOptions {
  fetch: FetchFunction
  /** REST API base URL, such as https://api.github.com or a GHES `/api/v3`. */
  apiUrl: string
  /** `owner/repo` that owns the pull request. */
  repository: string
  token: string
  userAgent: string
  /** Removes secret values from every outcome message. */
  redact: (text: string) => string
}

export interface GitHubComment {
  id: number
  url: string
}

export type GitHubCommentOutcome =
  | { status: 'created'; comment: GitHubComment }
  | { status: 'updated'; comment: GitHubComment }
  | { status: 'skipped'; reason: 'no-permission'; message: string }
  | { status: 'failed'; httpStatus?: number; message: string }

type FailedLookup = Exclude<
  GitHubCommentOutcome,
  { status: 'created' } | { status: 'updated' }
>

export type GitHubCommentLookup =
  | { status: 'found'; comment?: GitHubComment }
  | FailedLookup

export interface GitHubCommentClient {
  findMarkedComment(
    issueNumber: number,
    marker: string,
  ): Promise<GitHubCommentLookup>
  upsertComment(
    issueNumber: number,
    marker: string,
    body: string,
  ): Promise<GitHubCommentOutcome>
}

/** GitHub rejects issue comment bodies longer than this. */
export const gitHubCommentLimit = 65_536

const requestTimeoutMs = 10_000
const maxCommentPages = 10

const commentSchema = z.object({
  id: z.number(),
  body: z.string().nullable().optional(),
  html_url: z.string(),
})

const errorBodySchema = z.object({ message: z.string() })

/** Returns the `rel="next"` URL of a `Link` header. */
export function nextPageUrl(link: string | null): string | undefined {
  for (const part of link?.split(',') ?? []) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part.trim())
    if (match?.[1]) return match[1]
  }
  return undefined
}

function sameOrigin(url: string, base: string): boolean {
  return URL.canParse(url) && new URL(url).origin === new URL(base).origin
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const parsed = errorBodySchema.safeParse(await response.json())
    if (parsed.success) return parsed.data.message
  } catch {
    // The status line is enough when the body is not JSON.
  }
  return response.statusText
}

async function responseFailure(
  response: Response,
  redact: (text: string) => string,
): Promise<FailedLookup> {
  const detail = redact(await errorMessage(response))
  if (response.status === 403 || response.status === 404) {
    return {
      status: 'skipped',
      reason: 'no-permission',
      message: `GitHub API returned ${response.status}: ${detail}`,
    }
  }
  if (response.status === 401) {
    return {
      status: 'failed',
      httpStatus: 401,
      message: `GitHub rejected the token (401): ${detail}`,
    }
  }
  return {
    status: 'failed',
    httpStatus: response.status,
    message: `GitHub API returned ${response.status}: ${detail}`,
  }
}

function networkFailure(
  message: string,
  redact: (text: string) => string,
): FailedLookup {
  return {
    status: 'failed',
    message: redact(`GitHub API request failed: ${message}`),
  }
}

type RequestResult =
  | { ok: true; response: Response }
  | { ok: false; failure: FailedLookup }

/**
 * Creates a client that keeps one pull request comment per marker. The token
 * goes only into the `Authorization` header and never into an outcome.
 */
export function createGitHubCommentClient(
  options: GitHubCommentClientOptions,
): GitHubCommentClient {
  const repositoryUrl = `${options.apiUrl}/repos/${options.repository}`
  const request = async (
    url: string,
    method: string,
    body?: string,
  ): Promise<RequestResult> => {
    try {
      const response = await options.fetch(url, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${options.token}`,
          'Content-Type': 'application/json',
          'User-Agent': options.userAgent,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: body === undefined ? undefined : JSON.stringify({ body }),
        signal: AbortSignal.timeout(requestTimeoutMs),
      })
      if (response.ok) return { ok: true, response }
      return {
        ok: false,
        failure: await responseFailure(response, options.redact),
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, failure: networkFailure(message, options.redact) }
    }
  }

  const findMarkedComment: GitHubCommentClient['findMarkedComment'] = async (
    issueNumber,
    marker,
  ) => {
    let url: string | undefined =
      `${repositoryUrl}/issues/${issueNumber}/comments?per_page=100`
    for (let page = 0; url && page < maxCommentPages; page += 1) {
      const result = await request(url, 'GET')
      if (!result.ok) return result.failure
      const comments = z
        .array(commentSchema)
        .parse(await result.response.json())
      const marked = comments.find((comment) =>
        comment.body?.startsWith(marker),
      )
      if (marked) {
        return {
          status: 'found',
          comment: { id: marked.id, url: marked.html_url },
        }
      }
      const next = nextPageUrl(result.response.headers.get('link'))
      url = next && sameOrigin(next, options.apiUrl) ? next : undefined
    }
    return { status: 'found' }
  }

  const writeComment = async (
    url: string,
    method: 'POST' | 'PATCH',
    body: string,
  ): Promise<GitHubCommentOutcome> => {
    const result = await request(url, method, body)
    if (!result.ok) return result.failure
    const comment = commentSchema.parse(await result.response.json())
    return {
      status: method === 'POST' ? 'created' : 'updated',
      comment: { id: comment.id, url: comment.html_url },
    }
  }

  return {
    findMarkedComment,
    async upsertComment(issueNumber, marker, body) {
      const lookup = await findMarkedComment(issueNumber, marker)
      if (lookup.status !== 'found') return lookup
      return lookup.comment
        ? writeComment(
            `${repositoryUrl}/issues/comments/${lookup.comment.id}`,
            'PATCH',
            body,
          )
        : writeComment(
            `${repositoryUrl}/issues/${issueNumber}/comments`,
            'POST',
            body,
          )
    },
  }
}
