import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { requiredValue } from '../../../src/required-value'
import {
  fileContains,
  filesUnder,
  pickleCliPath,
  reporterResults,
} from '../sessions/session-fixture'

const canary = `canary-api-token-${crypto.randomUUID()}`
let workspace: string
let root: string
let pickleHome: string
let keychain: string
let server: ReturnType<typeof Bun.serve>
const received: string[] = []

// Launching a browser fails the run: API-only Scenarios must never open one.
const extensions = `
export default {
  webAutomationFactory: {
    async launch() {
      throw new Error('API-only Scenarios must not launch a browser')
    },
  },
}
`

const feature = `Feature: Items API
  Scenario: List items
    When I send a GET request to "/api/items"
    Then the response status is 200
    And the response body matches the "item-list" schema
    And the response JSON at "items[0].name" is "Pickle"

  Scenario: Echo the token
    Given the request header "Authorization" is "Bearer <secret:API_TOKEN>"
    When I send a GET request to "/api/echo"
    Then the response status is 2xx
    And the response body contains "a value the server never sends"
`

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      received.push(
        `${url.pathname} ${request.headers.get('authorization') ?? ''}`,
      )
      if (url.pathname === '/api/items') {
        return Response.json({ items: [{ name: 'Pickle', price: 3 }] })
      }
      return new Response(`token ${request.headers.get('authorization')}`)
    },
  })
  workspace = await mkdtemp(join(tmpdir(), 'pickle-run-api-'))
  root = join(workspace, 'project')
  pickleHome = join(workspace, 'home')
  keychain = join(workspace, 'keychain')
  await mkdir(join(root, 'features/schemas'), { recursive: true })
  await mkdir(pickleHome)
  await mkdir(keychain)
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      secrets: { API_TOKEN: { keychain: 'API_TOKEN' } },
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: { baseUrl: `http://127.0.0.1:${server.port}` },
        },
      },
    }),
  )
  await Bun.write(join(root, 'pickle.extensions.ts'), extensions)
  await Bun.write(join(root, 'features/items.feature'), feature)
  await Bun.write(
    join(root, 'features/schemas/item-list.schema.json'),
    JSON.stringify({
      type: 'object',
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: { required: ['name', 'price'] },
        },
      },
    }),
  )
  await Bun.write(join(keychain, 'API_TOKEN'), canary)
})

afterAll(async () => {
  await server.stop(true)
  await rm(workspace, { recursive: true, force: true })
})

async function runPickle(args: readonly string[]) {
  const child = Bun.spawn({
    cmd: [requiredValue(Bun.which('bun')), pickleCliPath, ...args],
    cwd: root,
    env: {
      ...Bun.env,
      CI: 'true',
      PICKLE_HOME: pickleHome,
      PICKLE_CACHE_ROOT: pickleHome,
      PICKLE_KEYCHAIN_DIR: keychain,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

test('pickle run executes API-only Scenarios without a browser, model, or Execution cache', async () => {
  const junit = join(workspace, 'junit.xml')
  const run = await runPickle([
    'run',
    '--reporter',
    'ndjson',
    '--cache-only',
    '--output',
    `junit=${junit}`,
  ])

  expect(run.stderr).not.toContain('must not launch a browser')
  expect(run.exitCode).toBe(1)
  const [listed, echoed] = reporterResults(run.stdout)
  const listedAttempt = listed?.attempts.at(-1)
  expect(listed?.state).toBe('passed')
  expect(listedAttempt?.inferenceCount).toBe(0)
  expect(listedAttempt?.executionMode).toBeUndefined()
  expect(listedAttempt?.steps[0]?.resolvedActions[0]?.description).toMatch(
    /^GET http:\/\/127\.0\.0\.1:\d+\/api\/items → 200 OK/,
  )

  // The token reached the server, but every record shows only its handle.
  expect(received).toContain(`/api/echo Bearer ${canary}`)
  expect(echoed?.state).toBe('failed')
  expect(echoed?.attempts.at(-1)?.message).toContain(
    'Expected the response body to contain "a value the server never sends"',
  )
  expect(echoed?.attempts.at(-1)?.message).toContain(
    'Response body: token Bearer <secret:API_TOKEN>',
  )
  expect(run.stdout).not.toContain(canary)
  expect(run.stderr).not.toContain(canary)
  const files = [...(await filesUnder(pickleHome)), junit]
  expect(files.some((file) => file.endsWith('trace.md'))).toBe(true)
  for (const file of files) {
    expect(await fileContains(file, canary), file).toBe(false)
  }
})
