import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  openTestRunStore,
  type CreateTestRunOptions,
  type RunEventPayload,
  suiteHealthSchema,
  type TestResultState,
} from '@pickle-spec/runner'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { z } from 'zod'
import { requiredValue } from '../../../src/required-value'
import { type McpToolCallResult, startMcpClient } from './mcp-client'

// Suite health over persisted Test runs seeded straight into the store. No
// adapter runs, no model is called, and no browser is started.
let workspace: string
let project: string
let pickleHome: string
const secretCanary = `mcp-health-secret-${crypto.randomUUID()}`
const revision = '4c1d9e0b7a2f6e3d5c8b1a0f9e8d7c6b5a4f3e2d'
const base = Date.parse('2026-11-20T08:00:00.000Z')

function scenarioFinished(
  scenarioId: string,
  state: TestResultState,
): RunEventPayload {
  return {
    type: 'scenario-finished',
    specification: { name: 'Checkout', uri: 'features/checkout.feature' },
    scenario: { id: scenarioId, name: `Scenario ${scenarioId}` },
    executionTargetProfile: { id: 'deterministic', adapter: 'custom' },
    scope: {
      scenarioId,
      executionTargetProfileId: 'deterministic',
      attempt: 1,
    },
    attempt: {
      attempt: 1,
      startedAt: new Date(base).toISOString(),
      finishedAt: new Date(base + 1_000).toISOString(),
      durationMs: 1_000,
      steps: [],
      evidenceAvailability: [
        { kind: 'screenshot', state: 'not-requested' },
        { kind: 'trace', state: 'not-requested' },
        { kind: 'recording', state: 'not-supported' },
        { kind: 'device-log', state: 'not-supported' },
        { kind: 'diagnostics', state: 'not-requested' },
      ],
      state,
      cacheOutcome: state === 'passed' ? 'hit' : 'miss',
      inferenceCount: state === 'passed' ? 0 : 2,
    },
  }
}

async function seedRun(
  id: string,
  offsetMs: number,
  results: RunEventPayload[],
  options: CreateTestRunOptions,
): Promise<void> {
  let clock = base + offsetMs
  const store = openTestRunStore({
    root: project,
    pickleHome,
    createId: () => id,
    now: () => new Date(clock),
  })
  const created = await store.create(options)
  for (const payload of results) await created.append(payload)
  clock += 5_000
  await created.materialize()
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-mcp-health-'))
  project = join(workspace, 'project')
  pickleHome = join(workspace, 'pickle-home')
  await mkdir(join(project, 'features'), { recursive: true })
  await Bun.write(
    join(project, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfile: { id: 'deterministic' },
      secrets: {
        PICKLE_MCP_HEALTH_CANARY: { keychain: 'PICKLE_MCP_HEALTH_CANARY' },
      },
    }),
  )
  // Two shard runs and the merged run `pickle merge` records for them.
  await seedRun('shard-1', 0, [scenarioFinished('pay', 'failed')], {
    applicationRevision: revision,
    shard: { index: 1, total: 2 },
  })
  await seedRun('shard-2', 0, [scenarioFinished('browse', 'passed')], {
    applicationRevision: revision,
    shard: { index: 2, total: 2 },
  })
  await seedRun(
    'run-merged',
    0,
    [scenarioFinished('pay', 'failed'), scenarioFinished('browse', 'passed')],
    { applicationRevision: revision, mergedFrom: ['shard-1', 'shard-2'] },
  )
  // A newer run without a recorded revision, whose suite name carries a
  // secret value the MCP output guard must redact.
  await seedRun(
    'run-unrevisioned',
    60_000,
    [scenarioFinished('pay', 'passed')],
    { suite: `nightly-${secretCanary}` },
  )
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

function structured(result: McpToolCallResult) {
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
  return suiteHealthSchema.parse(result.structuredContent)
}

function textOf(result: McpToolCallResult): string {
  return result.content
    .flatMap((item) => (item.type === 'text' ? [item.text] : []))
    .join('\n')
}

test('serves suite health with a revision filter over stdio', async () => {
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
      PICKLE_HOME: pickleHome,
      PICKLE_MCP_HEALTH_CANARY: secretCanary,
      PICKLE_KEYCHAIN_DIR: join(workspace, 'keychain'),
      NO_COLOR: '1',
    },
  })
  try {
    await client.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'pickle-health-test', version: '1.0.0' },
    })
    client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })

    const listed = z
      .object({
        tools: z.array(
          z.object({
            name: z.string(),
            inputSchema: z
              .object({ properties: z.record(z.string(), z.unknown()) })
              .loose(),
            annotations: z.object({ readOnlyHint: z.boolean() }).loose(),
          }),
        ),
      })
      .parse((await client.request('tools/list')).result)
    const tool = listed.tools.find((entry) => entry.name === 'suite_health')
    expect(tool?.annotations.readOnlyHint).toBe(true)
    expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual([
      'profile',
      'revision',
      'runs',
      'suite',
    ])

    // Without a filter: the merged run counts once in place of its shards.
    const all = structured(await client.callTool('suite_health'))
    expect(all.window).toMatchObject({
      size: 20,
      countedRuns: 2,
      foldedShardRuns: 2,
      partialShardRuns: 0,
      revisions: [{ revision, runs: 1 }],
      runsWithoutRevision: 1,
    })
    expect(all.window).not.toHaveProperty('revision')
    expect(all.runs.map((run) => run.id)).toEqual([
      'run-unrevisioned',
      'run-merged',
    ])
    expect(all.results).toMatchObject({ executed: 3, passed: 2, failed: 1 })
    expect(all.cache).toMatchObject({ lookups: 3, hits: 2, misses: 1 })
    expect(all.inference).toMatchObject({ total: 2, recordedRuns: 2 })
    expect(all.cost).toEqual({ state: 'not-recorded' })
    expect(all.runs[0]?.suite).toBe('nightly-<redacted>')

    // With the revision filter: the run without a revision is excluded.
    const filtered = structured(
      await client.callTool('suite_health', { runs: 10, revision }),
    )
    expect(filtered.window).toMatchObject({
      size: 10,
      revision,
      countedRuns: 1,
      foldedShardRuns: 2,
      revisions: [{ revision, runs: 1 }],
    })
    expect(filtered.runs.map((run) => run.id)).toEqual(['run-merged'])
    expect(filtered.runs[0]).toMatchObject({
      applicationRevision: revision,
      mergedFromCount: 2,
    })
    expect(filtered.runsPassed).toEqual({ count: 0, total: 1 })

    // No match: rates keep a zero denominator and durations stay absent.
    const none = structured(
      await client.callTool('suite_health', { revision: 'not-recorded' }),
    )
    expect(none.window.countedRuns).toBe(0)
    expect(none.runsPassed).toEqual({ count: 0, total: 0 })
    expect(none.duration.run).toEqual({ count: 0 })
    expect(none.inference.total).toBeUndefined()

    const invalid = await client.callTool('suite_health', { runs: 7 })
    expect(invalid.isError).toBe(true)
    expect(textOf(invalid)).toContain('Invalid arguments for suite_health')
    const unknown = await client.callTool('suite_health', { window: '7d' })
    expect(unknown.isError).toBe(true)
  } finally {
    const { exitCode, stderr } = await client.close()
    expect(exitCode).toBe(0)
    for (const line of client.stdoutLines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' })
    }
    expect(client.stdoutLines.join('\n')).not.toContain(secretCanary)
    expect(stderr).not.toContain(secretCanary)
  }
}, 60_000)
