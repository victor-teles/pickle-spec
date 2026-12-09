import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { requiredValue } from '../../../src/required-value'

const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')
const goodKey = 'sk-stub-accepted'

/**
 * `pickle doctor --check-model` against a stub OpenAI-compatible endpoint.
 * The profile uses Browserbase so the browser check needs no local Chrome,
 * and the stub also serves the application URL, so the model check is the
 * only check that can fail.
 */
describe('pickle doctor --check-model', () => {
  const modelRequests: (string | null)[] = []
  let server: ReturnType<typeof Bun.serve>
  let workspace: string
  let project: string

  beforeAll(async () => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        if (new URL(request.url).pathname !== '/v1/chat/completions') {
          return new Response('<h1>Shop</h1>')
        }
        const authorization = request.headers.get('authorization')
        modelRequests.push(authorization)
        return authorization === `Bearer ${goodKey}`
          ? Response.json({
              choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 12, completion_tokens: 1 },
            })
          : Response.json(
              { error: { message: `Invalid API key: ${authorization}` } },
              { status: 401 },
            )
      },
    })
    const origin = `http://127.0.0.1:${server.port}`
    workspace = await mkdtemp(join(tmpdir(), 'pickle-doctor-model-'))
    project = join(workspace, 'project')
    await mkdir(join(project, 'features'), { recursive: true })
    await Bun.write(
      join(project, 'pickle.config.jsonc'),
      JSON.stringify({
        schemaVersion: 1,
        specifications: 'features/**/*.feature',
        executionTargetProfiles: {
          web: {
            adapter: 'web',
            web: {
              baseUrl: `${origin}/`,
              browser: {
                environment: 'browserbase',
                model: {
                  name: 'stub-model',
                  baseURL: `${origin}/v1`,
                  apiKeyEnv: 'STUB_MODEL_KEY',
                },
              },
            },
          },
        },
      }),
    )
    await Bun.write(
      join(project, 'features/example.feature'),
      `@pickle:id:specmodelcheck000 @pickle:state:active
Feature: Example
  @pickle:id:scnmodelcheck0000
  Scenario: Open the shop
    Then the shop is shown
`,
    )
  })

  beforeEach(() => {
    modelRequests.length = 0
  })

  afterAll(async () => {
    await server.stop(true)
    await rm(workspace, { recursive: true, force: true })
  })

  async function doctor(key: string, ...flags: string[]) {
    const child = Bun.spawn({
      cmd: [requiredValue(Bun.which('bun')), pickleCliPath, 'doctor', ...flags],
      cwd: project,
      env: {
        ...Bun.env,
        NO_COLOR: '1',
        STUB_MODEL_KEY: key,
        BROWSERBASE_API_KEY: 'bb-unused',
        BROWSERBASE_PROJECT_ID: 'bb-project',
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

  test('makes no model request without the flag', async () => {
    const result = await doctor(goodKey)

    expect(modelRequests).toEqual([])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).not.toContain('Model check')
  })

  test('discloses the cost first and reports an accepted key', async () => {
    const result = await doctor(goodKey, '--check-model')

    expect(modelRequests).toEqual([`Bearer ${goodKey}`])
    expect(result.exitCode).toBe(0)
    expect(result.stdout.split('\n')[0]).toBe(
      'Model check: One short request per model: about 15 input tokens and a one-word reply. Your provider bills it at its normal rate.',
    )
    expect(result.stdout).toContain('✔ Model check [profile: web]')
    expect(result.stdout).toContain(
      'Model "openai-compatible/stub-model" answered and accepted the API key.',
    )
    expect(result.stdout).not.toContain(goodKey)
  })

  test('fails with exit code 2 when the endpoint rejects the key', async () => {
    const result = await doctor('sk-stub-revoked', '--check-model')

    expect(modelRequests).toEqual(['Bearer sk-stub-revoked'])
    expect(result.exitCode).toBe(2)
    expect(result.stdout).toContain('✖ Model check [profile: web]')
    expect(result.stdout).toContain(
      'The provider rejected the API key for model "openai-compatible/stub-model" (HTTP 401): Invalid API key: Bearer <redacted>',
    )
    expect(result.stdout).toContain(
      'Replace the key in STUB_MODEL_KEY or Studio → Settings → Credentials',
    )
    expect(result.stdout).not.toContain('sk-stub-revoked')
  })
})
