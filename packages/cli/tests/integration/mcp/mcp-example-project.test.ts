import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { z } from 'zod'
import { fixtureSwitches } from '../../../scripts/product-media/fixture-adapter'
import { requiredValue } from '../../../src/required-value'
import { type McpToolCallResult, startMcpClient } from './mcp-client'

// The apps/example Specifications, run by the scripted product-media adapter.
// No model is called and no browser is started.
const repositoryRoot = resolve(import.meta.dir, '../../../../..')
const exampleFeatures = join(repositoryRoot, 'apps/example/features')
const fixtureAdapterModule = resolve(
  import.meta.dir,
  '../../../scripts/product-media/fixture-adapter.ts',
)

let workspace: string
let project: string
let stateDirectory: string

const startedRunSchema = z.object({ runId: z.string() })
const eventPageSchema = z.object({
  nextSequence: z.number(),
  finished: z.boolean(),
})
const runSchema = z.object({
  status: z.string(),
  state: z.string(),
  sourceRunId: z.string().optional(),
  totals: z.record(z.string(), z.number()),
  results: z.array(
    z.object({
      scenarioName: z.string(),
      state: z.string(),
      executionMode: z.string().optional(),
      inferenceCount: z.number().optional(),
      cacheOutcome: z.string().optional(),
      message: z.string().optional(),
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

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-mcp-example-'))
  project = join(workspace, 'storefront')
  stateDirectory = join(workspace, 'fixture-state')
  await mkdir(stateDirectory, { recursive: true })
  await cp(exampleFeatures, join(project, 'features'), { recursive: true })
  await Bun.write(
    join(project, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      suites: { smoke: { tagExpression: '@smoke', states: ['active'] } },
      applicationRevision: 'storefront-demo',
      executionTargetProfiles: { demo: { adapter: 'custom' } },
      concurrency: 1,
    }),
  )
  await Bun.write(
    join(project, 'pickle.extensions.ts'),
    `import { createProductMediaExtensions } from ${JSON.stringify(fixtureAdapterModule)}

const fixture = createProductMediaExtensions(${JSON.stringify({
      stateDirectory,
      evidencePath: join(project, 'evidence.png'),
      stepDelayMs: 0,
    })})

export default { adapter: fixture.adapter! }
`,
  )
  await Bun.write(
    join(project, 'evidence.png'),
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
  )
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

test('lists the tools and runs the apps/example Specifications through pickle mcp', async () => {
  const client = startMcpClient({
    cmd: [
      requiredValue(Bun.which('bun')),
      resolve(import.meta.dir, '../../../src/cli.ts'),
      'mcp',
    ],
    cwd: project,
    env: {
      PATH: Bun.env.PATH,
      HOME: workspace,
      PICKLE_HOME: join(workspace, 'pickle-home'),
      PICKLE_CACHE_ROOT: join(workspace, 'execution-cache'),
      NO_COLOR: '1',
    },
  })

  async function runToEnd(args: Record<string, z.core.util.JSONType>) {
    const { runId } = structured(
      await client.callTool('start_run', args),
      startedRunSchema,
    )
    let afterSequence = 0
    for (let page = 0; page < 40; page++) {
      const events = structured(
        await client.callTool('get_run_events', {
          runId,
          afterSequence,
          waitMs: 2_000,
        }),
        eventPageSchema,
      )
      afterSequence = events.nextSequence
      if (events.finished) break
    }
    const run = structured(
      await client.callTool('get_run', { runId }),
      runSchema,
    )
    expect(run.status).toBe('finished')
    return { runId, run }
  }

  try {
    await client.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'pickle-example-test', version: '1.0.0' },
    })
    client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })

    const listed = z
      .object({ tools: z.array(z.object({ name: z.string() })) })
      .parse((await client.request('tools/list')).result)
    expect(listed.tools.map((tool) => tool.name).toSorted()).toEqual([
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

    const readiness = structured(
      await client.callTool('check_readiness'),
      z.object({ ready: z.boolean() }),
    )
    expect(readiness.ready).toBe(true)

    const catalog = structured(
      await client.callTool('list_specifications'),
      z.object({
        specifications: z.array(z.object({ uri: z.string() })),
        suites: z.array(z.object({ name: z.string() })),
      }),
    )
    expect(catalog.specifications.map((spec) => spec.uri).toSorted()).toEqual([
      'features/authentication.feature',
      'features/cart.feature',
      'features/catalog.feature',
      'features/checkout.feature',
    ])
    expect(catalog.suites.map((suite) => suite.name)).toEqual(['smoke'])

    // First run: Adaptive, and the checkout Scenario fails with evidence.
    const first = await runToEnd({ suite: 'smoke' })
    expect(first.run).toMatchObject({
      state: 'failed',
      totals: { passed: 1, failed: 1 },
    })
    const failure = first.run.results.find(
      (result) => result.state === 'failed',
    )
    expect(failure).toMatchObject({
      scenarioName: 'Standard customer completes a backpack order',
      executionMode: 'adaptive',
    })
    expect(failure?.message).toContain('Payment could not be processed')

    // After the application is fixed, a failures-only rerun passes.
    await Bun.write(join(stateDirectory, fixtureSwitches.paymentFixed), 'fixed')
    const rerun = await runToEnd({ rerun: first.runId, failures: true })
    expect(rerun.run).toMatchObject({
      sourceRunId: first.runId,
      state: 'passed',
      totals: { passed: 1 },
    })

    // Cache-only replays both Scenarios without model inference.
    const cached = await runToEnd({ suite: 'smoke', cacheOnly: true })
    expect(cached.run.state).toBe('passed')
    expect(cached.run.results).toHaveLength(2)
    for (const result of cached.run.results) {
      expect(result).toMatchObject({
        state: 'passed',
        executionMode: 'replay',
        cacheOutcome: 'hit',
        inferenceCount: 0,
      })
    }

    // Suite health over these runs: every run records the configured
    // application revision, so filtering by it keeps the same window.
    const healthSchema = z.object({
      window: z.object({
        countedRuns: z.number(),
        revisions: z.array(
          z.object({ revision: z.string(), runs: z.number() }),
        ),
      }),
      cache: z.object({ hits: z.number(), lookups: z.number() }),
    })
    const smoke = structured(
      await client.callTool('suite_health', { suite: 'smoke' }),
      healthSchema,
    )
    expect(smoke.window.countedRuns).toBeGreaterThanOrEqual(2)
    expect(smoke.window.revisions).toEqual([
      { revision: 'storefront-demo', runs: smoke.window.countedRuns },
    ])
    expect(smoke.cache.hits).toBeGreaterThanOrEqual(2)
    const sameRevision = structured(
      await client.callTool('suite_health', {
        suite: 'smoke',
        revision: 'storefront-demo',
      }),
      healthSchema,
    )
    expect(sameRevision.window.countedRuns).toBe(smoke.window.countedRuns)
  } finally {
    const { exitCode } = await client.close()
    expect(exitCode).toBe(0)
    for (const line of client.stdoutLines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' })
    }
  }
}, 60_000)
