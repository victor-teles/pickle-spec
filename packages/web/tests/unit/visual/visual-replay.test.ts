import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  finalScenarioAttempt,
  openLocalExecutionCache,
  runScenario,
} from '@pickle-spec/runner'
import { parseSpecification } from '@pickle-spec/spec'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  createWebAdapter,
  type VisualSnapshotMode,
  type WebAutomation,
  type WebAutomationFactory,
} from '../../../index'
import { requiredValue } from '../../../src/required-value'
import { encodePng, type RgbaImage } from '../../../src/visual/png'

function image(rgba: number[]): RgbaImage {
  const data = new Uint8Array(8 * 8 * 4)
  for (let pixel = 0; pixel < 64; pixel++) data.set(rgba, pixel * 4)
  return { width: 8, height: 8, data }
}

interface FakeBrowser {
  factory: WebAutomationFactory
  modelCalls: string[]
  screen: { png: Uint8Array }
  instructions: string[]
}

function fakeBrowser(): FakeBrowser {
  const modelCalls: string[] = []
  const instructions: string[] = []
  const screen = { png: encodePng(image([255, 255, 255, 255])) }
  const model = (name: string) => () => {
    modelCalls.push(name)
    throw new Error(`${name} must not be called for a visual step`)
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
    async captureVisual() {
      return {
        kind: 'captured',
        png: screen.png,
        environment: {
          deviceScaleFactor: 1,
          browser: 'Chromium 151',
          platform: 'Linux',
        },
        stable: true,
      }
    },
    async screenshot() {
      return new Uint8Array()
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async close() {},
  }
  return {
    modelCalls,
    screen,
    instructions,
    factory: {
      async launch() {
        return {
          async openContext() {
            return automation
          },
          async close() {},
        }
      },
    },
  }
}

const specification = parseSpecification({
  uri: 'features/checkout.feature',
  source: `
Feature: Checkout
  Scenario: Checkout looks right
    Given I am on "/checkout"
    Then the page matches the "checkout" screenshot
`,
})

let workspace: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-visual-replay-'))
  await mkdir(join(workspace, 'project'))
})

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true })
})

async function scenarioInput(
  browser: FakeBrowser,
  snapshots: VisualSnapshotMode,
) {
  const adapter = createWebAdapter(
    {
      baseUrl: 'https://example.test',
      screenshots: { outputDir: join(workspace, 'evidence') },
    },
    browser.factory,
    { visual: { snapshots, projectRoot: join(workspace, 'project') } },
  )
  const cache = await openLocalExecutionCache({
    projectRoot: join(workspace, 'project'),
    cacheRoot: join(workspace, 'cache'),
  })
  return {
    adapter,
    cache,
    input: {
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
    },
  }
}

describe('visual steps in Adaptive mode and Replay', () => {
  test('compile without the model, replay the same comparison, and never heal a mismatch', async () => {
    const browser = fakeBrowser()
    const recording = await scenarioInput(browser, 'update')
    const adaptive = await runScenario(recording.input)
    await recording.adapter.dispose?.()
    const adaptiveAttempt = finalScenarioAttempt(adaptive.result)
    expect(adaptiveAttempt).toMatchObject({
      state: 'passed',
      executionMode: 'adaptive',
      inferenceCount: 0,
    })
    expect(adaptiveAttempt.steps[1]?.visual).toMatchObject({
      outcome: 'created',
      baseline: 'features/checkout.feature-snapshots/checkout-web.png',
    })
    const entries = await recording.cache.inspect()
    expect(entries).toHaveLength(1)
    expect(await recording.cache.read(requiredValue(entries[0]).key)).toContain(
      '"kind":"match-screenshot"',
    )

    const comparing = await scenarioInput(browser, 'compare')
    const replay = await runScenario({
      ...comparing.input,
      cachePolicy: 'cache-only',
    })
    const replayAttempt = finalScenarioAttempt(replay.result)
    expect(replayAttempt).toMatchObject({
      state: 'passed',
      executionMode: 'replay',
      cacheOutcome: 'hit',
      inferenceCount: 0,
    })
    expect(replayAttempt.steps[1]?.visual?.outcome).toBe('matched')

    browser.screen.png = encodePng(image([0, 0, 0, 255]))
    const changed = await runScenario({
      ...comparing.input,
      cachePolicy: 'cache-only',
    })
    await comparing.adapter.dispose?.()
    const changedAttempt = finalScenarioAttempt(changed.result)
    expect(changedAttempt).toMatchObject({
      state: 'failed',
      executionMode: 'replay',
      cacheOutcome: 'hit',
      inferenceCount: 0,
    })
    expect(changedAttempt.failureKind).toBeUndefined()
    expect(changedAttempt.steps[1]?.visual).toMatchObject({
      outcome: 'different',
      differentPixels: 64,
    })
    expect(
      changedAttempt.steps[1]?.artifacts?.map((artifact) => artifact.name),
    ).toEqual(
      expect.arrayContaining([
        'step-02-visual-expected.png',
        'step-02-visual-actual.png',
        'step-02-visual-diff.png',
      ]),
    )
    expect(changed.events.map((event) => event.type)).not.toContain(
      'replay-diverged',
    )
    expect(changed.events.map((event) => event.type)).not.toContain(
      'adaptive-fallback-started',
    )
    expect(browser.modelCalls).toEqual([])
  })

  test('an Adaptive mismatch fails without the model and its comparison is not cached', async () => {
    const browser = fakeBrowser()
    const recording = await scenarioInput(browser, 'update')
    await runScenario({ ...recording.input, executionCache: undefined })
    await recording.adapter.dispose?.()
    browser.screen.png = encodePng(image([0, 0, 0, 255]))
    const comparing = await scenarioInput(browser, 'compare')
    const result = await runScenario(comparing.input)
    await comparing.adapter.dispose?.()
    expect(finalScenarioAttempt(result.result)).toMatchObject({
      state: 'failed',
      executionMode: 'adaptive',
      inferenceCount: 0,
    })
    // Only the passed navigation prefix may be cached, never the failed comparison.
    for (const entry of await comparing.cache.inspect()) {
      expect(await comparing.cache.read(entry.key)).not.toContain(
        'match-screenshot',
      )
    }
    expect(browser.modelCalls).toEqual([])
  })

  test('an invalid visual step fails with its reason before any model call', async () => {
    const browser = fakeBrowser()
    const invalid = parseSpecification({
      uri: 'features/bad.feature',
      source: `
Feature: Bad
  Scenario: Unknown option
    Then the page matches the "bad" screenshot
      | color | red |
`,
    })
    const { adapter } = await scenarioInput(browser, 'compare')
    const result = await runScenario({
      specification: invalid,
      scenario: requiredValue(invalid.scenarios[0]),
      executionTargetProfile: { id: 'web' },
      adapter,
    })
    await adapter.dispose?.()
    expect(finalScenarioAttempt(result.result).steps[0]).toMatchObject({
      state: 'failed',
      message:
        'Unknown visual comparison option "color". Use mask, threshold, max diff pixels.',
    })
    expect(browser.modelCalls).toEqual([])
  })
})
