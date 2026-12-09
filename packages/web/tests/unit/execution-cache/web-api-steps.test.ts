import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  finalScenarioAttempt,
  openLocalExecutionCache,
  runScenario,
} from '@pickle-spec/runner'
import { parseSpecification, type ScenarioStep } from '@pickle-spec/spec'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  createWebAdapter,
  type WebAutomation,
  type WebAutomationFactory,
} from '../../../index'
import { validInstructionsForStep } from '../../../src/execution-cache/web-cache-instructions'
import { sealWebCompiledSteps } from '../../../src/execution-cache/web-execution-cache'
import { requiredValue } from '../../../src/required-value'

const apiStep: ScenarioStep = {
  keyword: 'When ',
  text: 'I send a GET request to "/api/items"',
  type: 'action',
}
const uiStep: ScenarioStep = {
  keyword: 'When ',
  text: 'I am on "/items"',
  type: 'action',
}
const navigate = {
  instructions: [
    {
      kind: 'navigate' as const,
      url: { segments: [{ literal: 'https://example.test/items' }] },
    },
  ],
}
const marker = { instructions: [{ kind: 'api-step' as const }] }

describe('API step markers in the web Execution cache', () => {
  test('sealing fills API step positions and still stops at a missing browser step', () => {
    expect(
      sealWebCompiledSteps([undefined, navigate], [apiStep, uiStep, apiStep]),
    ).toEqual([marker, navigate, marker])
    expect(
      sealWebCompiledSteps(
        [undefined, undefined, navigate],
        [apiStep, uiStep, uiStep],
      ),
    ).toEqual([marker])
  })

  test('the marker is valid only as the sole instruction of an API step', () => {
    expect(validInstructionsForStep(marker.instructions, apiStep)).toBe(true)
    expect(validInstructionsForStep(navigate.instructions, apiStep)).toBe(false)
    expect(validInstructionsForStep(marker.instructions, uiStep)).toBe(false)
    expect(
      validInstructionsForStep(
        [...navigate.instructions, ...marker.instructions],
        uiStep,
      ),
    ).toBe(false)
  })
})

let server: ReturnType<typeof Bun.serve>
let workspace: string
const requests: string[] = []

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      requests.push(`${request.method} ${new URL(request.url).pathname}`)
      return Response.json({ id: 7 }, { status: 201 })
    },
  })
  workspace = await mkdtemp(join(tmpdir(), 'pickle-web-api-'))
  await mkdir(join(workspace, 'project'))
})

afterAll(async () => {
  await server.stop(true)
  await rm(workspace, { recursive: true, force: true })
})

function fakeBrowser() {
  const modelCalls: string[] = []
  const instructions: string[] = []
  const model = (name: string) => () => {
    modelCalls.push(name)
    throw new Error(`${name} must not be called`)
  }
  const automation: WebAutomation = {
    async navigate() {},
    observe: model('observe'),
    act: model('act'),
    verify: model('verify'),
    compileAssertion: model('compileAssertion'),
    async executeInstruction(instruction) {
      instructions.push(instruction.kind)
      return { success: true }
    },
    async screenshot() {
      return new Uint8Array()
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async close() {},
  }
  const factory: WebAutomationFactory = {
    async launch() {
      return {
        async openContext() {
          return automation
        },
        async close() {},
      }
    },
  }
  return { factory, modelCalls, instructions }
}

describe('mixed API and browser Scenarios', () => {
  test('cache the browser steps around API steps and replay them while API steps run live', async () => {
    const specification = parseSpecification({
      uri: 'features/items.feature',
      source: `
Feature: Items
  Scenario: Create then view
    Given I send a POST request to "http://127.0.0.1:${server.port}/api/items"
      """
      { "name": "Pickle" }
      """
    And I am on "/items"
    Then the response status is 201
    And the response JSON at "id" is 7
`,
    })
    const browser = fakeBrowser()
    const adapter = createWebAdapter(
      {
        baseUrl: 'https://example.test',
        screenshots: { outputDir: join(workspace, 'evidence') },
      },
      browser.factory,
    )
    const cache = await openLocalExecutionCache({
      projectRoot: join(workspace, 'project'),
      cacheRoot: join(workspace, 'cache'),
    })
    const input = {
      specification,
      scenario: requiredValue(specification.scenarios[0]),
      executionTargetProfile: { id: 'web' },
      adapter,
      executionCache: {
        store: cache,
        projectKey: cache.projectKey,
        sourceRunId: 'run',
      },
      applicationRevision: 'app-1',
    }
    const adaptive = finalScenarioAttempt((await runScenario(input)).result)
    expect(adaptive).toMatchObject({
      state: 'passed',
      executionMode: 'adaptive',
      inferenceCount: 0,
    })
    const entries = await cache.inspect()
    expect(entries).toHaveLength(1)
    const payload = requiredValue(
      await cache.read(requiredValue(entries[0]).key),
    )
    expect(payload.match(/"kind":"api-step"/g)).toHaveLength(3)
    expect(payload).toContain('"kind":"navigate"')

    const replay = finalScenarioAttempt(
      (await runScenario({ ...input, cachePolicy: 'cache-only' })).result,
    )
    await adapter.dispose?.()
    expect(replay).toMatchObject({
      state: 'passed',
      executionMode: 'replay',
      cacheOutcome: 'hit',
      inferenceCount: 0,
    })
    expect(requests).toEqual(['POST /api/items', 'POST /api/items'])
    expect(browser.instructions).toEqual(['navigate', 'navigate'])
    expect(browser.modelCalls).toEqual([])
  })
})
