import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parseSpecification,
  type ScenarioSelection,
  selectScenarios,
} from '@pickle-spec/spec'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  type ExecutionTargetAdapter,
  type RunEvent,
  runScenarios,
  type SecretValues,
  type TestResult,
} from '../../../../index'

const canary = 'canary-token-5f1d0c'
const uri = 'features/api/items.feature'
let server: ReturnType<typeof Bun.serve>
let baseUrl: string
let projectRoot: string
const received: string[] = []

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      received.push(
        `${request.method} ${url.pathname} ${request.headers.get('authorization') ?? ''}`,
      )
      if (url.pathname === '/api/items' && request.method === 'GET') {
        return Response.json({
          items: [{ name: 'Pickle', price: 3 }],
          count: 1,
        })
      }
      if (url.pathname === '/api/items' && request.method === 'POST') {
        return Response.json(
          {
            contentType: request.headers.get('content-type'),
            received: await request.json(),
          },
          { status: 201 },
        )
      }
      if (url.pathname === '/api/echo') {
        return new Response(`you sent ${request.headers.get('authorization')}`)
      }
      if (url.pathname === '/api/redirect') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://example.invalid/' },
        })
      }
      return new Response('not here', { status: 404 })
    },
  })
  baseUrl = `http://127.0.0.1:${server.port}`
  projectRoot = await mkdtemp(join(tmpdir(), 'pickle-api-'))
  const schemas = join(projectRoot, 'features/api/schemas')
  await mkdir(schemas, { recursive: true })
  await writeFile(
    join(schemas, 'item-list.schema.json'),
    JSON.stringify({
      type: 'object',
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'price'],
            properties: {
              name: { type: 'string' },
              price: { type: 'number' },
            },
          },
        },
      },
    }),
  )
  await writeFile(
    join(schemas, 'strict-name.schema.json'),
    JSON.stringify({
      type: 'object',
      properties: { items: { type: 'array', items: { required: ['sku'] } } },
    }),
  )
  await writeFile(
    join(schemas, 'conditional.schema.json'),
    '{ "if": { "type": "object" }, "then": { "required": ["x"] } }',
  )
})

afterAll(async () => {
  await server.stop(true)
  await rm(projectRoot, { recursive: true, force: true })
})

function selections(source: string): ScenarioSelection[] {
  return selectScenarios([parseSpecification({ uri, source })])
}

const secrets: SecretValues = {
  names: ['API_TOKEN'],
  value: (name) => (name === 'API_TOKEN' ? canary : undefined),
}

/** An adapter that records the steps it receives and passes them. */
function recordingAdapter(supportsApiSteps: boolean) {
  const opened: string[] = []
  const steps: string[] = []
  const adapter: ExecutionTargetAdapter = {
    supportsApiSteps,
    async openSession(input) {
      opened.push(input.scenario.name)
      return {
        async executeStep(step) {
          steps.push(step.text)
          return { state: 'passed', resolvedActions: [] }
        },
        async complete() {
          return { inferenceCount: 2 }
        },
        async close() {},
      }
    },
  }
  return { adapter, opened, steps }
}

async function run(
  source: string,
  adapter: ExecutionTargetAdapter = recordingAdapter(false).adapter,
  options: { base?: string; cacheOnly?: boolean } = { base: baseUrl },
): Promise<{ results: TestResult[]; events: RunEvent[] }> {
  const events: RunEvent[] = []
  const runs = await runScenarios({
    selections: selections(source),
    targets: [{ executionTargetProfile: { id: 'api' }, adapter }],
    secrets,
    cachePolicy: options.cacheOnly === false ? undefined : 'cache-only',
    api: {
      projectRoot,
      baseUrls: options.base ? new Map([['api', options.base]]) : undefined,
    },
    onEvent: (event) => {
      events.push(event)
    },
  })
  return { results: runs.map(({ result }) => result), events }
}

function feature(steps: string): string {
  return `Feature: Items API\n  Scenario: Check\n${steps
    .trim()
    .split('\n')
    .map((line) => `    ${line.trim()}`)
    .join('\n')}\n`
}

function failureOf(result: TestResult | undefined): string {
  return result?.attempts.at(-1)?.message ?? ''
}

describe('API-only Scenarios', () => {
  test('pass without opening an adapter session, model, or Execution cache', async () => {
    const recording = recordingAdapter(false)
    const { results, events } = await run(
      feature(`
        When I send a GET request to "/api/items"
        Then the response status is 200
        And the response status is 2xx
        And the response body matches the "item-list" schema
        And the response JSON at "items[0].name" is "Pickle"
        And the response JSON at "count" is 1
        And the response body contains "Pickle"
      `),
      recording.adapter,
    )
    const attempt = results[0]?.attempts.at(-1)
    expect(results[0]?.state).toBe('passed')
    expect(recording.opened).toEqual([])
    expect(attempt?.inferenceCount).toBe(0)
    expect(attempt?.executionMode).toBeUndefined()
    expect(attempt?.cacheOutcome).toBeUndefined()
    expect(attempt?.steps[0]?.resolvedActions[0]?.description).toMatch(
      /^GET http:\/\/127\.0\.0\.1:\d+\/api\/items → 200 OK \(\d+ ms\)$/,
    )
    const action = events.find((event) => event.type === 'action-finished')
    expect(action?.type === 'action-finished' && action.action).toMatchObject({
      target: { after: { summary: expect.stringContaining('200 OK') } },
      screenshots: { before: { state: 'not-supported' } },
    })
  })

  test('send a JSON body with a JSON content type and keep redirects unfollowed', async () => {
    const { results } = await run(
      feature(`
        When I send a POST request to "/api/items"
          """
          { "name": "Pickle" }
          """
        Then the response status is 201
        And the response JSON at "contentType" is "application/json"
        And the response JSON at "received.name" is "Pickle"
        When I send a GET request to "/api/redirect"
        Then the response status is 302
      `),
    )
    expect(failureOf(results[0])).toBe('')
    expect(results[0]?.state).toBe('passed')
  })

  test.each([
    [
      'Then the response status is 201',
      'Expected response status 201 but received 200 OK (GET http',
    ],
    [
      'Then the response JSON at "items[0].name" is "Cucumber"',
      'Expected the response JSON at "items[0].name" to be "Cucumber" but it is "Pickle"',
    ],
    [
      'Then the response JSON at "items[3].name" is "Pickle"',
      'The response JSON has no value at "items[3].name"',
    ],
    [
      'Then the response body matches the "strict-name" schema',
      'does not match the "strict-name" schema (features/api/schemas/strict-name.schema.json): at items[0].sku:',
    ],
    [
      'Then the response body matches the "conditional" schema',
      'cannot be used: Conditional schemas (if/then/else) are not supported',
    ],
    [
      'Then the response body matches the "missing" schema',
      'Schema file features/api/schemas/missing.schema.json does not exist',
    ],
    [
      'Then the response body contains "Cucumber"',
      'Expected the response body to contain "Cucumber"',
    ],
  ])('fail a response check: %s', async (check, message) => {
    const { results } = await run(
      feature(`
        When I send a GET request to "/api/items"
        ${check}
      `),
    )
    expect(results[0]?.state).toBe('failed')
    expect(failureOf(results[0])).toContain(message)
  })

  test('show a bounded response excerpt in a failed check', async () => {
    const { results } = await run(
      feature(`
        When I send a GET request to "/api/items"
        Then the response status is 500
      `),
    )
    expect(failureOf(results[0])).toContain(
      'Response body: {"items":[{"name":"Pickle","price":3}],"count":1}',
    )
  })

  test('explain a check before any request and a relative URL without a base URL', async () => {
    const noRequest = await run(feature('Then the response status is 200'))
    expect(failureOf(noRequest.results[0])).toContain(
      'No API response to check. Send a request first',
    )
    const noBase = await run(
      feature('When I send a GET request to "/api/items"'),
      undefined,
      { base: undefined },
    )
    expect(failureOf(noBase.results[0])).toContain(
      'Set web.baseUrl on a web profile or server.url',
    )
  })

  test('send secret headers without recording their values', async () => {
    received.length = 0
    const { results, events } = await run(
      feature(`
        Given the request header "Authorization" is "Bearer <secret:API_TOKEN>"
        When I send a GET request to "/api/echo"
        Then the response status is 200
        And the response body contains "nothing like this"
      `),
    )
    expect(received).toEqual([`GET /api/echo Bearer ${canary}`])
    expect(results[0]?.state).toBe('failed')
    expect(failureOf(results[0])).toContain(
      'Response body: you sent Bearer <secret:API_TOKEN>',
    )
    const serialized = JSON.stringify({ results, events })
    expect(serialized).not.toContain(canary)
    expect(serialized).toContain('headers: authorization')
  })

  test('refuse a setup Scenario of API steps only', async () => {
    await expect(
      run(
        `Feature: Setup
  @pickle:setup:api
  Scenario: Sign in
    When I send a GET request to "/api/items"
`,
        { ...recordingAdapter(true).adapter, supportsSessionState: true },
      ),
    ).rejects.toThrow('Setup Scenario "Sign in" has only API steps')
  })
})

describe('mixed Scenarios', () => {
  const mixed = feature(`
    Given the request header "Authorization" is "Bearer <secret:API_TOKEN>"
    And I send a POST request to "/api/items"
      """
      { "name": "Pickle" }
      """
    When I open the item list
    Then the response status is 201
    And I see "Pickle"
  `)

  test('send API steps to the runner and the rest to the adapter', async () => {
    const recording = recordingAdapter(true)
    received.length = 0
    const { results } = await run(
      mixed,
      { ...recording.adapter, supportsSecretHandles: false },
      { base: baseUrl, cacheOnly: false },
    )
    expect(failureOf(results[0])).toBe('')
    expect(results[0]?.state).toBe('passed')
    expect(recording.steps).toEqual(['I open the item list', 'I see "Pickle"'])
    expect(received).toEqual([`POST /api/items Bearer ${canary}`])
    expect(results[0]?.attempts.at(-1)?.inferenceCount).toBe(2)
  })

  test('are refused on adapters that cannot mix API steps', async () => {
    await expect(run(mixed, recordingAdapter(false).adapter)).rejects.toThrow(
      'cannot mix API steps with its own steps, required by Scenario "Check"',
    )
  })
})
