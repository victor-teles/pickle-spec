import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  openTestRunStore,
  resolveLocalProjectStorage,
} from '@pickle-spec/runner'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { z } from 'zod'
import { requiredValue } from '../../../src/required-value'
import { type McpToolCallResult, startMcpClient } from './mcp-client'

let workspace: string
let project: string
let pickleHome: string
const secretCanary = `mcp-secret-${crypto.randomUUID()}`
// Stored only in the credential store, never in the environment.
const storedCanary = `mcp-stored-${crypto.randomUUID()}`
const runtimeCanary = `mcp-runtime-${crypto.randomUUID()}@example.test`

const extensions = `
import { join } from 'node:path'

export default {
  adapter: {
    async openSession() {
      return {
        async executeStep(step, _signal, context) {
          if (step.text === 'the order is confirmed') {
            return { state: 'passed' as const, resolvedActions: [{ description: 'Confirm order' }] }
          }
          const value = context?.runtimeBindings.find((binding) => binding.name === 'token')?.value
          const secret = process.env.PICKLE_MCP_CANARY
          const stored = (
            await Bun.file(join(process.env.PICKLE_KEYCHAIN_DIR, 'PICKLE_MCP_STORED')).text()
          ).trim()
          const directory = process.env.PICKLE_MCP_ARTIFACTS
          const log = join(directory, \`device-\${crypto.randomUUID()}.log\`)
          const screenshot = join(directory, \`screen-\${crypto.randomUUID()}.png\`)
          await Bun.write(log, \`device log: request failed with \${secret}\\n\`)
          await Bun.write(screenshot, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))
          return {
            state: 'failed' as const,
            message: \`Payment declined for \${value} using \${secret} and \${stored}\`,
            resolvedActions: [{ description: \`Apply \${value}\` }],
            diagnostics: [
              {
                occurredAt: '2026-12-01T12:00:00.000Z',
                level: 'error' as const,
                origin: 'adapter' as const,
                message: \`Adapter diagnostic with \${value} and \${secret}\`,
              },
            ],
            artifacts: [
              { kind: 'device-log' as const, path: log, mediaType: 'text/plain' },
              { kind: 'screenshot' as const, path: screenshot, mediaType: 'image/png' },
            ],
          }
        },
        async close() {},
      }
    },
  },
}
`

const specification = `@pickle:id:specmcp000000000 @pickle:state:active
Feature: Checkout through MCP
  @pickle:id:scnmcppass000000
  Scenario: Confirm an order
    Then the order is confirmed

  @pickle:id:scnmcpfail000000
  Scenario Outline: Pay with a private value
    When the private value <token> is applied

    @pickle:id:exsmcp0000000000
    Examples:
      | pickle_id        | token |
      | rowmcp0000000000 | ${runtimeCanary} |
`

const startedRunSchema = z.object({ runId: z.string(), status: z.string() })
const eventPageSchema = z.object({
  events: z.array(z.object({ type: z.string(), sequence: z.number() })),
  nextSequence: z.number(),
  finished: z.boolean(),
})
const runSchema = z.object({
  id: z.string(),
  status: z.string(),
  state: z.string(),
  sourceRunId: z.string().optional(),
  startedByThisServer: z.boolean(),
  totals: z.record(z.string(), z.number()),
  results: z.array(
    z.object({
      scenarioName: z.string(),
      state: z.string(),
      flaky: z.boolean(),
      executionMode: z.string().optional(),
      inferenceCount: z.number().optional(),
      cacheOutcome: z.string().optional(),
      failureKind: z.string().optional(),
      message: z.string().optional(),
    }),
  ),
})
const artifactSchema = z.object({
  kind: z.string(),
  path: z.string(),
  mediaType: z.string().optional(),
})
const testResultsSchema = z.object({
  results: z.array(
    z.object({
      state: z.string(),
      attempts: z.array(
        z.object({
          steps: z.array(
            z.object({ artifacts: z.array(artifactSchema).optional() }),
          ),
        }),
      ),
    }),
  ),
})

function structured<Schema extends z.ZodType>(
  result: McpToolCallResult,
  schema: Schema,
): z.output<Schema> {
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
  return schema.parse(result.structuredContent)
}

function textOf(result: McpToolCallResult): string {
  return result.content
    .flatMap((item) => (item.type === 'text' ? [item.text] : []))
    .join('\n')
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-mcp-'))
  project = join(workspace, 'project')
  pickleHome = join(workspace, 'pickle-home')
  await mkdir(join(project, 'features'), { recursive: true })
  await mkdir(join(workspace, 'adapter-artifacts'), { recursive: true })
  await Bun.write(
    join(project, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfile: { id: 'deterministic' },
      secrets: {
        PICKLE_MCP_CANARY: { keychain: 'PICKLE_MCP_CANARY' },
        PICKLE_MCP_STORED: { keychain: 'PICKLE_MCP_STORED' },
      },
    }),
  )
  await Bun.write(join(project, 'pickle.extensions.ts'), extensions)
  await Bun.write(
    join(workspace, 'keychain', 'PICKLE_MCP_STORED'),
    storedCanary,
  )
  await Bun.write(join(project, 'features', 'checkout.feature'), specification)
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

function startServer() {
  return startMcpClient({
    cmd: [
      requiredValue(Bun.which('bun')),
      resolve(import.meta.dir, '../../../src/cli.ts'),
      'mcp',
    ],
    cwd: project,
    env: {
      ...Bun.env,
      NO_COLOR: '1',
      PICKLE_HOME: pickleHome,
      PICKLE_MCP_CANARY: secretCanary,
      PICKLE_MCP_ARTIFACTS: join(workspace, 'adapter-artifacts'),
      PICKLE_KEYCHAIN_DIR: join(workspace, 'keychain'),
    },
  })
}

type McpClient = ReturnType<typeof startServer>

async function waitForRun(client: McpClient, runId: string) {
  let afterSequence = 0
  const types: string[] = []
  for (let page = 0; page < 40; page++) {
    const events = structured(
      await client.callTool('get_run_events', {
        runId,
        afterSequence,
        waitMs: 2_000,
      }),
      eventPageSchema,
    )
    types.push(...events.events.map((event) => event.type))
    afterSequence = events.nextSequence
    if (events.finished && events.events.length === 0) return types
  }
  throw new Error(`Test run ${runId} did not finish`)
}

test('serves a read-and-run MCP session over stdio without leaking secrets', async () => {
  const client = startServer()
  try {
    // Lifecycle: requests before initialize are rejected.
    const early = await client.request('tools/list')
    expect(early.error?.code).toBe(-32_600)
    const initialized = await client.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'pickle-mcp-test', version: '1.0.0' },
    })
    expect(initialized.result).toMatchObject({
      protocolVersion: '2025-11-25',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'pickle-spec' },
    })
    client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })

    const listed = await client.request('tools/list')
    const tools = z
      .object({
        tools: z.array(
          z.object({
            name: z.string(),
            inputSchema: z.object({ type: z.literal('object') }).loose(),
          }),
        ),
      })
      .parse(listed.result)
    expect(tools.tools.map((tool) => tool.name).toSorted()).toEqual([
      'act',
      'cancel_run',
      'check_readiness',
      'close_session',
      'get_artifact',
      'get_exploration_findings',
      'get_failure_trace',
      'get_run',
      'get_run_events',
      'get_test_results',
      'list_runs',
      'list_specifications',
      'locate',
      'observe',
      'open_session',
      'screenshot',
      'start_exploration',
      'start_run',
      'suite_health',
    ])

    // Readiness reuses the pickle doctor checks.
    const readiness = structured(
      await client.callTool('check_readiness'),
      z.object({
        ready: z.boolean(),
        checks: z.array(
          z.object({ kind: z.string(), title: z.string(), detail: z.string() }),
        ),
      }),
    )
    expect(readiness.checks).toContainEqual(
      expect.objectContaining({ kind: 'passed', title: 'Project files' }),
    )

    const catalog = structured(
      await client.callTool('list_specifications'),
      z.object({
        specifications: z.array(
          z.object({
            uri: z.string(),
            scenarios: z.array(z.object({ id: z.string(), name: z.string() })),
          }),
        ),
        profiles: z.array(z.object({ id: z.string() })),
      }),
    )
    expect(catalog.specifications).toHaveLength(1)
    expect(catalog.specifications[0]?.uri).toBe('features/checkout.feature')
    expect(
      catalog.specifications[0]?.scenarios.map((scenario) => scenario.name),
    ).toContain('Confirm an order')
    expect(catalog.profiles).toEqual([{ id: 'deterministic' }])

    // Invalid tool calls: unknown tools are protocol errors, bad arguments are tool errors.
    const unknown = await client.request('tools/call', {
      name: 'edit_feature',
      arguments: {},
    })
    expect(unknown.error?.code).toBe(-32_602)
    const invalid = await client.callTool('start_run', { failures: true })
    expect(invalid.isError).toBe(true)
    expect(textOf(invalid)).toContain('failures requires rerun')
    const missingRun = await client.callTool('get_run', { runId: 'missing' })
    expect(missingRun.isError).toBe(true)

    // Start a run and stream its events until it finishes.
    const started = structured(
      await client.callTool('start_run'),
      startedRunSchema,
    )
    expect(started.status).toBe('running')
    const eventTypes = await waitForRun(client, started.runId)
    expect(eventTypes[0]).toBe('run-started')
    expect(
      eventTypes.filter((type) => type === 'scenario-finished'),
    ).toHaveLength(2)

    const run = structured(
      await client.callTool('get_run', { runId: started.runId }),
      runSchema,
    )
    expect(run).toMatchObject({
      id: started.runId,
      status: 'finished',
      state: 'failed',
      totals: { passed: 1, failed: 1 },
    })
    const failed = run.results.find((result) => result.state === 'failed')
    expect(failed?.message).toContain('<token>')
    expect(failed?.message).toContain('<redacted>')

    // Full results and artifacts for the failure.
    const results = structured(
      await client.callTool('get_test_results', {
        runId: started.runId,
        states: ['failed'],
      }),
      testResultsSchema,
    )
    expect(results.results).toHaveLength(1)
    const artifacts = (results.results[0]?.attempts ?? []).flatMap((attempt) =>
      attempt.steps.flatMap((step) => step.artifacts ?? []),
    )
    const log = artifacts.find((artifact) => artifact.kind === 'device-log')
    const screenshot = artifacts.find(
      (artifact) => artifact.kind === 'screenshot',
    )
    const runDirectory = join(
      resolveLocalProjectStorage(project, pickleHome).runsDirectory,
      started.runId,
    )
    expect(log?.path.startsWith(join(runDirectory, 'artifacts'))).toBe(true)

    const logRead = structured(
      await client.callTool('get_artifact', {
        runId: started.runId,
        path: requiredValue(log?.path),
      }),
      z.object({ delivery: z.literal('text'), text: z.string() }),
    )
    expect(logRead.text).toContain('device log: request failed with <redacted>')
    const screenshotRead = await client.callTool('get_artifact', {
      runId: started.runId,
      path: requiredValue(screenshot?.path),
    })
    expect(screenshotRead.content).toContainEqual({
      type: 'image',
      mimeType: 'image/png',
      data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64'),
    })
    const outside = await client.callTool('get_artifact', {
      runId: started.runId,
      path: join(project, 'pickle.config.jsonc'),
    })
    expect(outside.isError).toBe(true)

    // A failures-only rerun is a new persisted run that records its source.
    const rerun = structured(
      await client.callTool('start_run', {
        rerun: started.runId,
        failures: true,
      }),
      startedRunSchema,
    )
    await waitForRun(client, rerun.runId)
    const rerunResult = structured(
      await client.callTool('get_run', { runId: rerun.runId }),
      runSchema,
    )
    expect(rerunResult.sourceRunId).toBe(started.runId)
    expect(rerunResult.results.map((result) => result.scenarioName)).toEqual([
      'Pay with a private value',
    ])

    const passingId = requiredValue(
      catalog.specifications[0]?.scenarios.find(
        (scenario) => scenario.name === 'Confirm an order',
      )?.id,
    )
    const cacheOnly = structured(
      await client.callTool('start_run', {
        scenarioIds: [passingId],
        cacheOnly: true,
      }),
      startedRunSchema,
    )
    await waitForRun(client, cacheOnly.runId)
    // Cache-only never falls back to Adaptive: the miss is reported as recorded.
    const cacheOnlyRun = structured(
      await client.callTool('get_run', { runId: cacheOnly.runId }),
      runSchema,
    )
    expect(cacheOnlyRun.startedByThisServer).toBe(true)
    expect(cacheOnlyRun.results).toEqual([
      expect.objectContaining({
        scenarioName: 'Confirm an order',
        state: 'failed',
        executionMode: 'replay',
        cacheOutcome: 'miss',
        inferenceCount: 0,
        failureKind: 'cache-miss',
      }),
    ])

    const recent = structured(
      await client.callTool('list_runs', { limit: 5 }),
      z.object({
        total: z.number(),
        runs: z.array(z.object({ id: z.string(), status: z.string() })),
      }),
    )
    expect(recent.runs.map((item) => item.id)).toEqual([
      cacheOnly.runId,
      rerun.runId,
      started.runId,
    ])
    expect(recent.runs.every((item) => item.status === 'finished')).toBe(true)
  } finally {
    const { exitCode, stderr } = await client.close()
    expect(exitCode).toBe(0)
    // Stdout carries only JSON-RPC messages.
    for (const line of client.stdoutLines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' })
    }
    const transcript = client.stdoutLines.join('\n')
    expect(transcript).not.toContain(secretCanary)
    expect(transcript).not.toContain(storedCanary)
    expect(transcript).not.toContain(runtimeCanary)
    expect(stderr).not.toContain(secretCanary)
    expect(stderr).not.toContain(storedCanary)
    expect(stderr).not.toContain(runtimeCanary)
  }

  // Runs started over MCP are the persisted runs Studio lists, and no
  // Studio ownership marker is left behind for recovery to misreport.
  const store = openTestRunStore({ root: project, pickleHome })
  const runs = await store.list()
  expect(runs).toHaveLength(3)
  const owners = [
    ...new Bun.Glob('*/studio-owner.json').scanSync({
      cwd: resolveLocalProjectStorage(project, pickleHome).runsDirectory,
    }),
  ]
  expect(owners).toEqual([])
}, 60_000)

test('cancels a run it started and finalizes it as cancelled', async () => {
  const blockingProject = join(workspace, 'blocking-project')
  await mkdir(join(blockingProject, 'features'), { recursive: true })
  await Bun.write(
    join(blockingProject, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfile: { id: 'deterministic' },
    }),
  )
  await Bun.write(
    join(blockingProject, 'pickle.extensions.ts'),
    `export default {
  adapter: {
    async openSession() {
      return {
        async executeStep(_step, signal) {
          while (!signal?.aborted) await Bun.sleep(5)
          throw new DOMException('Scenario cancelled', 'AbortError')
        },
        async close() {},
      }
    },
  },
}
`,
  )
  await Bun.write(
    join(blockingProject, 'features', 'blocking.feature'),
    `@pickle:id:specmcpblock00000 @pickle:state:active
Feature: Blocking
  @pickle:id:scnmcpblock00000
  Scenario: Wait for cancellation
    Then it waits
`,
  )
  const client = startMcpClient({
    cmd: [
      requiredValue(Bun.which('bun')),
      resolve(import.meta.dir, '../../../src/cli.ts'),
      'mcp',
    ],
    cwd: blockingProject,
    env: { ...Bun.env, NO_COLOR: '1', PICKLE_HOME: pickleHome },
  })
  try {
    await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'pickle-mcp-test', version: '1.0.0' },
    })
    client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    const started = structured(
      await client.callTool('start_run'),
      startedRunSchema,
    )
    let afterSequence = 0
    let stepStarted = false
    for (let page = 0; page < 20 && !stepStarted; page++) {
      const events = structured(
        await client.callTool('get_run_events', {
          runId: started.runId,
          afterSequence,
          waitMs: 1_000,
        }),
        eventPageSchema,
      )
      stepStarted = events.events.some((event) => event.type === 'step-started')
      afterSequence = events.nextSequence
    }
    expect(stepStarted).toBe(true)
    const running = structured(
      await client.callTool('get_run', { runId: started.runId }),
      runSchema.partial({ state: true }),
    )
    expect(running.status).toBe('running')

    const cancelled = structured(
      await client.callTool('cancel_run', { runId: started.runId }),
      z.object({ cancelled: z.boolean() }),
    )
    expect(cancelled.cancelled).toBe(true)
    const run = structured(
      await client.callTool('get_run', { runId: started.runId }),
      runSchema,
    )
    expect(run).toMatchObject({ status: 'finished', state: 'cancelled' })
  } finally {
    expect((await client.close()).exitCode).toBe(0)
  }
}, 30_000)
