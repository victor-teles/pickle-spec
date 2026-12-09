import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { z } from 'zod'
import { requiredValue } from '../../../src/required-value'
import { fakeFactory, shop } from '../explore/shop-fixture'
import { type McpToolCallResult, startMcpClient } from './mcp-client'

/**
 * `start_exploration` over stdio JSON-RPC against the planted-bug shop, with
 * the scripted explorer standing in for the model.
 */
let workspace: string
let server: ReturnType<typeof shop>
// Echoed into the finding by the fake explorer; must never reach MCP output.
const modelKeyCanary = `mcp-explore-key-${crypto.randomUUID()}`

async function createProject(name: string, baseUrl: string): Promise<string> {
  const root = join(workspace, name)
  await mkdir(join(root, 'features'), { recursive: true })
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: {
            baseUrl,
            browser: { modelName: 'anthropic/claude-sonnet-4-6' },
          },
        },
      },
    }),
  )
  await Bun.write(join(root, 'pickle.extensions.ts'), fakeFactory)
  return root
}

function startServer(root: string) {
  return startMcpClient({
    cmd: [
      requiredValue(Bun.which('bun')),
      resolve(import.meta.dir, '../../../src/cli.ts'),
      'mcp',
    ],
    cwd: root,
    env: {
      ...Bun.env,
      NO_COLOR: '1',
      PICKLE_HOME: join(workspace, 'home'),
      PICKLE_KEYCHAIN_DIR: join(workspace, 'keychain'),
      PICKLE_EXPLORE_SHOP_URL: `http://127.0.0.1:${server.port}`,
      ANTHROPIC_API_KEY: modelKeyCanary,
      PICKLE_EXPLORE_ECHO: 'ANTHROPIC_API_KEY',
    },
  })
}

type McpClient = ReturnType<typeof startServer>

async function initialize(client: McpClient): Promise<void> {
  await client.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'pickle-explore-test', version: '1.0.0' },
  })
  client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
}

function structured<Value>(
  result: McpToolCallResult,
  schema: z.ZodType<Value>,
): Value {
  expect(result.isError ?? false).toBe(false)
  return schema.parse(result.structuredContent)
}

function errorText(result: McpToolCallResult): string {
  expect(result.isError).toBe(true)
  return result.content
    .map((item) => (item.type === 'text' ? item.text : ''))
    .join('\n')
}

async function waitForFinish(client: McpClient, runId: string) {
  for (let poll = 0; poll < 200; poll += 1) {
    const run = structured(
      await client.callTool('get_run', { runId }),
      z.object({ status: z.string(), state: z.string().optional() }).loose(),
    )
    if (run.status === 'finished') return run
    await Bun.sleep(50)
  }
  throw new Error(`Exploration run ${runId} did not finish`)
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-mcp-explore-'))
  await mkdir(join(workspace, 'keychain'), { recursive: true })
  server = shop({ fixed: false })
})

afterAll(async () => {
  void server.stop(true)
  await rm(workspace, { recursive: true, force: true })
})

test('start_exploration is listed, gated by confirmation, and produces findings', async () => {
  const root = await createProject('shop', `http://127.0.0.1:${server.port}`)
  const client = startServer(root)
  try {
    await initialize(client)
    const listed = z
      .object({
        tools: z.array(
          z.object({
            name: z.string(),
            description: z.string(),
            inputSchema: z
              .object({ required: z.array(z.string()).optional() })
              .loose(),
          }),
        ),
      })
      .parse((await client.request('tools/list')).result)
    const tool = listed.tools.find((item) => item.name === 'start_exploration')
    expect(tool?.description).toContain('calls the model')
    expect(tool?.description).toContain('confirm: true')
    expect(tool?.inputSchema.required).toContain('confirm')

    const unconfirmed: Record<string, z.core.util.JSONType>[] = [
      {},
      { confirm: false },
      { confirm: 'yes' },
    ]
    for (const args of unconfirmed) {
      expect(
        errorText(await client.callTool('start_exploration', args)),
      ).toContain('Pass confirm: true')
    }
    const none = structured(
      await client.callTool('list_runs'),
      z.object({ total: z.number() }).loose(),
    )
    expect(none.total).toBe(0)

    const started = structured(
      await client.callTool('start_exploration', {
        confirm: true,
        goal: 'Buy a notebook',
        maxSteps: 8,
        timeoutMs: 60_000,
      }),
      z.object({ runId: z.string(), status: z.literal('running') }),
    )
    const run = await waitForFinish(client, started.runId)
    expect(run.state).toBe('passed')

    const findings = structured(
      await client.callTool('get_exploration_findings', {
        runId: started.runId,
      }),
      z
        .object({
          runId: z.string(),
          record: z
            .object({
              goal: z.string(),
              stopReason: z.string(),
              findings: z.array(
                z
                  .object({
                    id: z.string(),
                    title: z.string(),
                    severity: z.string(),
                    actual: z.string(),
                  })
                  .loose(),
              ),
            })
            .loose(),
        })
        .loose(),
    )
    expect(findings.record.goal).toBe('Buy a notebook')
    expect(findings.record.stopReason).toBe('agent-done')
    expect(findings.record.findings).toEqual([
      expect.objectContaining({
        id: 'f1',
        severity: 'high',
        title: 'Cart shows 1 item after adding the notebook twice',
      }),
    ])
    // The fake explorer echoed the model key into the finding.
    expect(findings.record.findings[0]?.actual).toContain('<redacted>')

    const listedRuns = structured(
      await client.callTool('list_runs'),
      z
        .object({
          runs: z.array(
            z.object({ id: z.string(), exploration: z.unknown() }).loose(),
          ),
        })
        .loose(),
    )
    expect(listedRuns.runs[0]).toMatchObject({
      id: started.runId,
      exploration: { role: 'explore' },
    })
  } finally {
    const closed = await client.close()
    expect(closed.exitCode).toBe(0)
    expect(client.stdoutLines.join('\n')).not.toContain(modelKeyCanary)
  }
})

test('start_exploration refuses a non-local base URL with no override', async () => {
  const root = await createProject('remote', 'https://shop.example.com')
  const client = startServer(root)
  try {
    await initialize(client)
    expect(
      errorText(
        await client.callTool('start_exploration', {
          confirm: true,
          goal: 'Buy a notebook',
        }),
      ),
    ).toContain('not a local address')
    expect(
      errorText(
        await client.callTool('start_exploration', {
          confirm: true,
          allowRemote: true,
        }),
      ),
    ).toContain('allowRemote')
    const runs = structured(
      await client.callTool('list_runs'),
      z.object({ total: z.number() }).loose(),
    )
    expect(runs.total).toBe(0)
  } finally {
    expect((await client.close()).exitCode).toBe(0)
  }
})
