import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  createGitHubCommentClient,
  type FetchFunction,
  nextPageUrl,
} from '../../../src/ci/github-api'

const token = 'ghs_canary_token_value'
const marker = '<!-- pickle-spec-report:ci/test -->'

interface RecordedRequest {
  method: string
  url: string
  authorization: string | null
  version: string | null
  body?: string
}

interface FakeResponse {
  status?: number
  json: object
  link?: string
}

function fakeGitHub(responses: FakeResponse[]) {
  const requests: RecordedRequest[] = []
  const fetch: FetchFunction = async (url, init) => {
    const headers = new Headers(init.headers)
    requests.push({
      method: init.method ?? 'GET',
      url,
      authorization: headers.get('authorization'),
      version: headers.get('x-github-api-version'),
      body: z.string().optional().safeParse(init.body).data,
    })
    const next = responses.shift()
    if (!next) throw new Error(`Unexpected request ${init.method} ${url}`)
    return new Response(JSON.stringify(next.json), {
      status: next.status ?? 200,
      headers: next.link ? { link: next.link } : {},
    })
  }
  return { fetch, requests }
}

function client(fetch: FetchFunction, apiUrl = 'https://api.github.com') {
  return createGitHubCommentClient({
    fetch,
    apiUrl,
    repository: 'acme/app',
    token,
    userAgent: 'pickle-spec/test',
    redact: (text) => text.replaceAll(token, '<redacted>'),
  })
}

const comment = (id: number, body: string) => ({
  id,
  body,
  html_url: `https://github.com/acme/app/pull/42#issuecomment-${id}`,
})

describe('GitHub comment client', () => {
  test('creates a comment when no marked comment exists', async () => {
    const github = fakeGitHub([
      { json: [comment(1, 'Looks good')] },
      { status: 201, json: comment(9, `${marker}\nSummary`) },
    ])

    const outcome = await client(github.fetch).upsertComment(
      42,
      marker,
      `${marker}\nSummary`,
    )

    expect(outcome).toEqual({
      status: 'created',
      comment: {
        id: 9,
        url: 'https://github.com/acme/app/pull/42#issuecomment-9',
      },
    })
    expect(github.requests.map(({ method, url }) => [method, url])).toEqual([
      [
        'GET',
        'https://api.github.com/repos/acme/app/issues/42/comments?per_page=100',
      ],
      ['POST', 'https://api.github.com/repos/acme/app/issues/42/comments'],
    ])
    expect(JSON.parse(github.requests[1]?.body ?? '{}')).toEqual({
      body: `${marker}\nSummary`,
    })
    expect(github.requests[0]?.authorization).toBe(`Bearer ${token}`)
    expect(github.requests[0]?.version).toBe('2022-11-28')
  })

  test('updates the marked comment found on page 2 through the Link header', async () => {
    const page2 =
      'https://api.github.com/repositories/1/issues/42/comments?per_page=100&page=2'
    const github = fakeGitHub([
      {
        json: [comment(1, `Quoting ${marker} later`)],
        link: `<${page2}>; rel="next", <${page2}>; rel="last"`,
      },
      { json: [comment(7, `${marker}\nOld summary`)] },
      { json: comment(7, `${marker}\nNew summary`) },
    ])

    const outcome = await client(github.fetch).upsertComment(
      42,
      marker,
      `${marker}\nNew summary`,
    )

    expect(outcome).toMatchObject({ status: 'updated', comment: { id: 7 } })
    expect(github.requests.map(({ method, url }) => [method, url])).toEqual([
      [
        'GET',
        'https://api.github.com/repos/acme/app/issues/42/comments?per_page=100',
      ],
      ['GET', page2],
      ['PATCH', 'https://api.github.com/repos/acme/app/issues/comments/7'],
    ])
  })

  test('ignores a comment that quotes the marker after its start', async () => {
    const github = fakeGitHub([
      { json: [comment(3, `> ${marker}\nquoted`)] },
      { status: 201, json: comment(4, marker) },
    ])

    const outcome = await client(github.fetch).upsertComment(42, marker, marker)

    expect(outcome.status).toBe('created')
  })

  test('does not follow a next link to another origin', async () => {
    const github = fakeGitHub([
      {
        json: [],
        link: '<https://evil.example/steal?page=2>; rel="next"',
      },
      { status: 201, json: comment(5, marker) },
    ])

    await client(github.fetch).upsertComment(42, marker, marker)

    expect(github.requests.map(({ url }) => url)).not.toContain(
      'https://evil.example/steal?page=2',
    )
  })

  test('skips without permission on 403 and 404', async () => {
    for (const status of [403, 404]) {
      const github = fakeGitHub([
        { status, json: { message: 'Resource not accessible by integration' } },
      ])

      const outcome = await client(github.fetch).upsertComment(42, marker, '')

      expect(outcome).toMatchObject({
        status: 'skipped',
        reason: 'no-permission',
      })
    }
  })

  test('fails on 401 with the token redacted from the message', async () => {
    const github = fakeGitHub([
      { status: 401, json: { message: `Bad credentials for ${token}` } },
    ])

    const outcome = await client(github.fetch).upsertComment(42, marker, '')

    expect(outcome).toEqual({
      status: 'failed',
      httpStatus: 401,
      message:
        'GitHub rejected the token (401): Bad credentials for <redacted>',
    })
    expect(JSON.stringify(outcome)).not.toContain(token)
  })

  test('reports a network error as a failure without the token', async () => {
    const outcome = await client(async () => {
      throw new Error(`connect ECONNREFUSED with ${token}`)
    }).upsertComment(42, marker, '')

    expect(outcome.status).toBe('failed')
    expect(JSON.stringify(outcome)).not.toContain(token)
  })

  test('sends requests to a GitHub Enterprise Server API URL', async () => {
    const github = fakeGitHub([
      { json: [] },
      { status: 201, json: comment(2, marker) },
    ])

    await client(
      github.fetch,
      'https://github.example.com/api/v3',
    ).upsertComment(42, marker, marker)

    expect(github.requests.map(({ url }) => url)).toEqual([
      'https://github.example.com/api/v3/repos/acme/app/issues/42/comments?per_page=100',
      'https://github.example.com/api/v3/repos/acme/app/issues/42/comments',
    ])
  })

  test('parses rel="next" from a Link header', () => {
    expect(
      nextPageUrl(
        '<https://api.github.com/x?page=1>; rel="prev", <https://api.github.com/x?page=3>; rel="next"',
      ),
    ).toBe('https://api.github.com/x?page=3')
    expect(nextPageUrl('<https://api.github.com/x?page=1>; rel="prev"')).toBe(
      undefined,
    )
    expect(nextPageUrl(null)).toBeUndefined()
  })
})
