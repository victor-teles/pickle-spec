import { describe, expect, test } from 'vitest'
import {
  actionsRunUrl,
  readGitHubContext,
} from '../../../src/ci/github-environment'

function eventFile(source: string) {
  return async (path: string) => {
    if (path !== '/event.json') throw new Error(`Unexpected path ${path}`)
    return source
  }
}

const pullRequestEvent = {
  pull_request: {
    number: 42,
    head: { repo: { full_name: 'acme/app' } },
  },
  repository: { full_name: 'acme/app' },
}

const actions = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'acme/app',
  GITHUB_EVENT_NAME: 'pull_request',
  GITHUB_EVENT_PATH: '/event.json',
}

describe('readGitHubContext', () => {
  test('reads the pull request number from a pull_request event file', async () => {
    const context = await readGitHubContext(
      { ...actions, GITHUB_RUN_ID: '7', GITHUB_TOKEN: 'ghs_token_value' },
      eventFile(JSON.stringify(pullRequestEvent)),
    )

    expect(context).toMatchObject({
      inActions: true,
      token: 'ghs_token_value',
      apiUrl: 'https://api.github.com',
      pullRequest: {
        number: 42,
        baseRepository: 'acme/app',
        headRepository: 'acme/app',
      },
    })
    expect(actionsRunUrl(context)).toBe(
      'https://github.com/acme/app/actions/runs/7',
    )
  })

  test('reads pull_request_target events the same way', async () => {
    const context = await readGitHubContext(
      { ...actions, GITHUB_EVENT_NAME: 'pull_request_target' },
      eventFile(JSON.stringify(pullRequestEvent)),
    )

    expect(context.pullRequest?.number).toBe(42)
  })

  test('has no pull request for push, schedule, and merge queue events', async () => {
    for (const eventName of ['push', 'schedule', 'merge_group']) {
      const context = await readGitHubContext(
        { ...actions, GITHUB_EVENT_NAME: eventName },
        eventFile(JSON.stringify(pullRequestEvent)),
      )
      expect(context.pullRequest).toBeUndefined()
    }
  })

  test('detects a fork and a deleted fork head repository', async () => {
    const fork = await readGitHubContext(
      actions,
      eventFile(
        JSON.stringify({
          ...pullRequestEvent,
          pull_request: {
            number: 42,
            head: { repo: { full_name: 'someone/app' } },
          },
        }),
      ),
    )
    const deleted = await readGitHubContext(
      actions,
      eventFile(
        JSON.stringify({
          ...pullRequestEvent,
          pull_request: { number: 42, head: { repo: null } },
        }),
      ),
    )

    expect(fork.pullRequest?.headRepository).toBe('someone/app')
    expect(deleted.pullRequest).toMatchObject({
      number: 42,
      baseRepository: 'acme/app',
    })
    expect(deleted.pullRequest?.headRepository).toBeUndefined()
  })

  test('keeps a GitHub Enterprise Server API and server URL', async () => {
    const context = await readGitHubContext(
      {
        GITHUB_API_URL: 'https://github.example.com/api/v3/',
        GITHUB_SERVER_URL: 'https://github.example.com',
      },
      eventFile('{}'),
    )

    expect(context.apiUrl).toBe('https://github.example.com/api/v3')
    expect(context.serverUrl).toBe('https://github.example.com')
    expect(context.inActions).toBe(false)
  })

  test('treats an unreadable or invalid event file as no pull request', async () => {
    const missing = await readGitHubContext(actions, async () => {
      throw new Error('ENOENT')
    })
    const invalid = await readGitHubContext(actions, async () => 'not json')

    expect(missing.pullRequest).toBeUndefined()
    expect(invalid.pullRequest).toBeUndefined()
  })
})
