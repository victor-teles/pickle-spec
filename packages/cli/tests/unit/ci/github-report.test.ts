import { describe, expect, test } from 'vitest'
import type { TestRunManifest } from '@pickle-spec/runner'
import type { FetchFunction } from '../../../src/ci/github-api'
import {
  type ReportDependencies,
  runReportCommand,
} from '../../../src/ci/github-report'
import type { ReportCommandInput } from '../../../src/command-inputs'
import { loadConfigBestEffort } from '../../../src/run/run-outputs'

const token = 'ghs_canary_token_value'
const canary = 'sk-canary-secret-value'
const finishedAt = '2026-08-15T12:00:02.000Z'

function manifest(extras: Partial<TestRunManifest> = {}): TestRunManifest {
  return {
    schemaVersion: 2,
    id: 'run-ci',
    startedAt: '2026-08-15T12:00:00.000Z',
    finishedAt,
    state: 'failed',
    results: [
      {
        schemaVersion: 2,
        specification: { name: 'Checkout', uri: 'features/checkout.feature' },
        scenario: { name: 'Pay for the order', id: 'scnpay' },
        executionTargetProfile: { id: 'deterministic' },
        state: 'failed',
        startedAt: finishedAt,
        finishedAt,
        durationMs: 0,
        attempts: [
          {
            attempt: 1,
            startedAt: finishedAt,
            finishedAt,
            durationMs: 0,
            state: 'failed',
            steps: [],
            message: `Declined with ${canary} and ${token}`,
            evidenceAvailability: [],
          },
        ],
      },
    ],
    ...extras,
  }
}

interface Harness {
  deps: ReportDependencies
  summaries: Map<string, string>
  stdout: string[]
  stderr: string[]
  requests: { method: string; url: string; body: string }[]
}

const pullRequestEvent = JSON.stringify({
  pull_request: { number: 42, head: { repo: { full_name: 'acme/app' } } },
  repository: { full_name: 'acme/app' },
})

function harness(
  env: Record<string, string>,
  options: { run?: TestRunManifest; event?: string } = {},
): Harness {
  const summaries = new Map<string, string>([['/summary.md', 'Earlier step\n']])
  const stdout: string[] = []
  const stderr: string[] = []
  const requests: Harness['requests'] = []
  const comments: { id: number; body: string }[] = []
  const fetch: FetchFunction = async (url, init) => {
    const method = init.method ?? 'GET'
    const body = new TextDecoder().decode(
      await new Response(init.body).arrayBuffer(),
    )
    requests.push({ method, url, body })
    if (method === 'GET') return Response.json(comments.map(withUrl))
    const parsed = JSON.parse(body).body
    if (method === 'POST') {
      comments.push({ id: comments.length + 1, body: parsed })
      return Response.json(withUrl(comments.at(-1) ?? { id: 0, body: '' }), {
        status: 201,
      })
    }
    const id = Number(url.split('/').at(-1))
    const existing = comments.find((comment) => comment.id === id)
    if (existing) existing.body = parsed
    return Response.json(withUrl(existing ?? { id, body: parsed }))
  }
  return {
    summaries,
    stdout,
    stderr,
    requests,
    deps: {
      fetch,
      env: { GITHUB_STEP_SUMMARY: '/summary.md', ...env },
      async readFile(path) {
        if (path !== '/event.json') throw new Error('missing')
        return options.event ?? pullRequestEvent
      },
      async appendFile(path, text) {
        if (path !== '/summary.md') throw new Error(`EACCES ${path}`)
        summaries.set(path, `${summaries.get(path) ?? ''}${text}`)
      },
      stdout: (text) => stdout.push(text),
      stderr: (line) => stderr.push(line),
      loadRun: async () => options.run ?? manifest(),
      // A path with no configuration file: only environment values redact.
      loadConfig: () =>
        loadConfigBestEffort('/nonexistent/pickle.config.jsonc'),
    },
  }
}

function withUrl(comment: { id: number; body: string }) {
  return {
    ...comment,
    html_url: `https://github.com/acme/app/pull/42#issuecomment-${comment.id}`,
  }
}

const pullRequestEnv = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'acme/app',
  GITHUB_EVENT_NAME: 'pull_request',
  GITHUB_EVENT_PATH: '/event.json',
  GITHUB_WORKFLOW: 'CI',
  GITHUB_JOB: 'specifications',
  GITHUB_RUN_ID: '7',
  GITHUB_TOKEN: token,
  ANTHROPIC_API_KEY: canary,
}

const commentInput: ReportCommandInput = { target: 'github', comment: true }

describe('pickle report github', () => {
  test('appends to an existing job summary instead of replacing it', async () => {
    const run = harness({ GITHUB_REPOSITORY: 'acme/app', GITHUB_RUN_ID: '7' })

    expect(
      await runReportCommand({ target: 'github', comment: false }, run.deps),
    ).toBe(0)

    const summary = run.summaries.get('/summary.md') ?? ''
    expect(summary.startsWith('Earlier step\n## Pickle Spec: failed')).toBe(
      true,
    )
    expect(summary).toContain(
      '[HTML report and run archive](<https://github.com/acme/app/actions/runs/7>)',
    )
    expect(run.stdout).toEqual([])
    expect(run.requests).toEqual([])
  })

  test('prints the summary to stdout without GITHUB_STEP_SUMMARY', async () => {
    const run = harness({})
    run.deps.env = {}

    expect(
      await runReportCommand({ target: 'github', comment: false }, run.deps),
    ).toBe(0)

    expect(run.stdout.join('')).toContain('## Pickle Spec: failed')
    expect(run.summaries.get('/summary.md')).toBe('Earlier step\n')
  })

  test('fails with exit 2 semantics when the job summary cannot be written', async () => {
    const run = harness({ GITHUB_STEP_SUMMARY: '/read-only.md' })

    await expect(
      runReportCommand({ target: 'github', comment: false }, run.deps),
    ).rejects.toThrow('Could not write the GitHub job summary')
  })

  test.each([
    {
      reason: 'not running in GitHub Actions',
      env: { ...pullRequestEnv, GITHUB_ACTIONS: '' },
    },
    {
      reason: 'no pull request for the push event',
      env: { ...pullRequestEnv, GITHUB_EVENT_NAME: 'push' },
    },
    {
      reason: 'no pull request for the workflow_dispatch event',
      env: { ...pullRequestEnv, GITHUB_EVENT_NAME: 'workflow_dispatch' },
    },
    {
      reason: 'GITHUB_TOKEN is not set',
      env: { ...pullRequestEnv, GITHUB_TOKEN: '' },
    },
  ])('skips the comment quietly: $reason', async ({ reason, env }) => {
    const run = harness(env)

    expect(await runReportCommand(commentInput, run.deps)).toBe(0)

    expect(run.stderr).toEqual([`GITHUB comment skipped: ${reason}`])
    expect(run.requests).toEqual([])
  })

  test('skips the comment for a pull request from a fork', async () => {
    const run = harness(pullRequestEnv, {
      event: JSON.stringify({
        pull_request: {
          number: 42,
          head: { repo: { full_name: 'someone/app' } },
        },
        repository: { full_name: 'acme/app' },
      }),
    })

    expect(await runReportCommand(commentInput, run.deps)).toBe(0)

    expect(run.stderr).toEqual([
      'GITHUB comment skipped: pull request comes from a fork',
    ])
    expect(run.requests).toEqual([])
  })

  test('creates one comment, then updates it on the next report', async () => {
    const run = harness(pullRequestEnv)

    expect(await runReportCommand(commentInput, run.deps)).toBe(0)
    expect(await runReportCommand(commentInput, run.deps)).toBe(0)

    expect(run.requests.map(({ method }) => method)).toEqual([
      'GET',
      'POST',
      'GET',
      'PATCH',
    ])
    expect(run.stderr).toEqual([
      'GITHUB comment created https://github.com/acme/app/pull/42#issuecomment-1',
      'GITHUB comment updated https://github.com/acme/app/pull/42#issuecomment-1',
    ])
    const body = JSON.parse(run.requests[1]?.body ?? '{}').body
    expect(
      body.startsWith('<!-- pickle-spec-report:CI/specifications -->\n'),
    ).toBe(true)
  })

  test('includes shard coordinates in the comment key', async () => {
    const run = harness(pullRequestEnv, {
      run: manifest({ shard: { index: 2, total: 3 } }),
    })

    await runReportCommand(commentInput, run.deps)

    expect(JSON.parse(run.requests[1]?.body ?? '{}').body).toMatch(
      /^<!-- pickle-spec-report:CI\/specifications\/shard-2-of-3 -->\n/,
    )
  })

  test('uses --comment-key as given and keeps it inside the HTML comment', async () => {
    const run = harness(pullRequestEnv)

    await runReportCommand(
      { ...commentInput, commentKey: 'e2e --> <b>' },
      run.deps,
    )

    expect(JSON.parse(run.requests[1]?.body ?? '{}').body).toMatch(
      /^<!-- pickle-spec-report:e2e - b -->\n/,
    )
  })

  test('warns without failing when the GitHub API fails', async () => {
    const run = harness(pullRequestEnv)
    run.deps.fetch = async () =>
      Response.json({ message: `Server error near ${token}` }, { status: 500 })

    expect(await runReportCommand(commentInput, run.deps)).toBe(0)

    expect(run.stdout).toEqual([
      '::warning::Pickle Spec could not update the PR comment: GitHub API returned 500: Server error near <redacted>\n',
    ])
  })

  test('keeps the token and project secrets out of the summary and comment', async () => {
    const run = harness(pullRequestEnv)

    await runReportCommand(commentInput, run.deps)

    const written = [
      run.summaries.get('/summary.md') ?? '',
      ...run.requests.map(({ body }) => body),
      ...run.stdout,
      ...run.stderr,
    ].join('\n')
    expect(written).toContain('Declined with')
    expect(written).not.toContain(token)
    expect(written).not.toContain(canary)
  })
})
