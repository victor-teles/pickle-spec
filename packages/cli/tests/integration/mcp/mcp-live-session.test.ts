import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { z } from 'zod'
import { requiredValue } from '../../../src/required-value'
import { fakeFactory, shop } from '../explore/shop-fixture'
import { type McpToolCallResult, startMcpClient } from './mcp-client'

/**
 * Live session tools over stdio JSON-RPC against the planted-bug shop. The
 * scripted web automation plays the browser and the model; it shows the
 * value of SHOP_TOKEN on the page so redaction can be checked.
 */
let workspace: string
let server: ReturnType<typeof shop>
const secretCanary = `live-shop-token-${crypto.randomUUID()}`
const modelKeyCanary = `live-model-key-${crypto.randomUUID()}`

async function createProject(): Promise<string> {
  const root = join(workspace, 'project')
  await mkdir(join(root, 'features'), { recursive: true })
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      secrets: { SHOP_TOKEN: { keychain: 'SHOP_TOKEN' } },
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: {
            baseUrl: `http://127.0.0.1:${server.port}`,
            browser: { modelName: 'anthropic/claude-sonnet-4-6' },
          },
        },
        phone: {
          adapter: 'mobile',
          mobile: {
            executionTarget: 'android-emulator',
            application: { id: 'dev.pickle.shop', binaryPath: 'shop.apk' },
          },
        },
      },
    }),
  )
  await Bun.write(join(root, 'pickle.extensions.ts'), fakeFactory)
  await Bun.write(join(workspace, 'keychain', 'SHOP_TOKEN'), secretCanary)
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
      PICKLE_EXPLORE_OBSERVE_LOG: join(workspace, 'observe.log'),
      PICKLE_EXPLORE_ECHO: 'SHOP_TOKEN',
      SHOP_TOKEN: secretCanary,
      ANTHROPIC_API_KEY: modelKeyCanary,
    },
  })
}

type McpClient = ReturnType<typeof startServer>

async function initialize(client: McpClient): Promise<void> {
  await client.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'pickle-live-session-test', version: '1.0.0' },
  })
  client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
}

function structured<Value>(
  result: McpToolCallResult,
  schema: z.ZodType<Value>,
): Value {
  expect(result.isError ?? false, JSON.stringify(result.content)).toBe(false)
  return schema.parse(result.structuredContent)
}

function errorText(result: McpToolCallResult): string {
  expect(result.isError).toBe(true)
  return result.content
    .map((item) => (item.type === 'text' ? item.text : ''))
    .join('\n')
}

const openedSchema = z.object({
  sessionId: z.string(),
  profile: z.string(),
  url: z.string(),
})
const observedSchema = z.object({
  url: z.string(),
  title: z.string(),
  snapshot: z.string(),
  truncated: z.boolean(),
})
const actedSchema = z.object({
  success: z.boolean(),
  action: z.string().optional(),
  modelCalls: z.literal(1),
  url: z.string().optional(),
})

async function observedInstructions(): Promise<string[]> {
  const file = Bun.file(join(workspace, 'observe.log'))
  if (!(await file.exists())) return []
  return (await file.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => z.string().parse(JSON.parse(line)))
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-mcp-live-'))
  await mkdir(join(workspace, 'keychain'), { recursive: true })
  server = shop({ fixed: false })
})

afterAll(async () => {
  void server.stop(true)
  await rm(workspace, { recursive: true, force: true })
})

test('a scripted client opens a live session, observes, acts, locates, and closes it', async () => {
  const root = await createProject()
  const client = startServer(root)
  try {
    await initialize(client)
    const tools = z
      .object({ tools: z.array(z.object({ name: z.string() })) })
      .parse((await client.request('tools/list')).result)
      .tools.map((tool) => tool.name)
    expect(tools).toEqual(
      expect.arrayContaining([
        'open_session',
        'observe',
        'act',
        'locate',
        'screenshot',
        'close_session',
        'get_failure_trace',
      ]),
    )
    expect(tools.some((name) => /code|eval|script/i.test(name))).toBe(false)

    const opened = structured(
      await client.callTool('open_session', {}),
      openedSchema,
    )
    expect(opened.profile).toBe('web')
    expect(opened.url).toBe(`http://127.0.0.1:${server.port}`)

    const home = structured(
      await client.callTool('observe', { sessionId: opened.sessionId }),
      observedSchema,
    )
    expect(home.snapshot).toContain('Add to cart')
    expect(home.snapshot).toContain('<redacted>')

    for (const instruction of [
      'Click the Add to cart button for the notebook',
      'Click the Add to cart button for the notebook',
      'Open the cart',
    ]) {
      const acted = structured(
        await client.callTool('act', {
          sessionId: opened.sessionId,
          instruction,
        }),
        actedSchema,
      )
      expect(acted.success).toBe(true)
    }
    const cart = structured(
      await client.callTool('observe', { sessionId: opened.sessionId }),
      observedSchema,
    )
    // The planted bug is visible to the agent.
    expect(cart.url).toBe(`http://127.0.0.1:${server.port}/cart`)
    expect(cart.snapshot).toContain('1 item')

    const located = structured(
      await client.callTool('locate', {
        sessionId: opened.sessionId,
        description: 'the cart link',
      }),
      z.object({
        modelCalls: z.literal(1),
        candidates: z.array(z.object({ selector: z.string().optional() })),
      }),
    )
    expect(located.candidates[0]?.selector).toBe('#cart-link')

    const screenshot = await client.callTool('screenshot', {
      sessionId: opened.sessionId,
    })
    expect(screenshot.isError ?? false).toBe(false)
    expect(screenshot.content).toContainEqual(
      expect.objectContaining({ type: 'image', mimeType: 'image/png' }),
    )

    expect(
      errorText(
        await client.callTool('act', {
          sessionId: opened.sessionId,
          instruction: `Type ${secretCanary} into the token field`,
        }),
      ),
    ).toContain('configured secret or credential value')
    expect(
      errorText(
        await client.callTool('act', {
          sessionId: opened.sessionId,
          instruction: 'Type <secret:SHOP_TOKEN> into the token field',
        }),
      ),
    ).toContain('do not fill <secret:NAME> handles')

    structured(
      await client.callTool('close_session', { sessionId: opened.sessionId }),
      z.object({ closed: z.literal(true) }),
    )
    expect(
      errorText(
        await client.callTool('observe', { sessionId: opened.sessionId }),
      ),
    ).toContain('was closed with close_session')

    expect(
      errorText(await client.callTool('open_session', { profile: 'phone' })),
    ).toContain('A live session supports web profiles only')
    expect(
      errorText(
        await client.callTool('open_session', { path: 'https://example.com/' }),
      ),
    ).toContain("path must stay on the profile's origin")

    const idle = structured(
      await client.callTool('open_session', { idleTimeoutMs: 1_000 }),
      openedSchema,
    )
    await Bun.sleep(1_500)
    expect(
      errorText(
        await client.callTool('observe', { sessionId: idle.sessionId }),
      ),
    ).toContain('was closed after its idle time limit')
  } finally {
    const closed = await client.close()
    expect(closed.exitCode).toBe(0)
    const output = client.stdoutLines.join('\n')
    expect(output).not.toContain(secretCanary)
    expect(output).not.toContain(modelKeyCanary)
    expect(closed.stderr).not.toContain(secretCanary)
  }
  // Refused instructions never reached the model.
  const instructions = await observedInstructions()
  expect(instructions).toHaveLength(4)
  expect(instructions.join('\n')).not.toContain(secretCanary)
  expect(instructions.join('\n')).not.toContain('<secret:')
})
