import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  finalScenarioAttempt,
  type TestResult,
  testResultSchema,
} from '@pickle-spec/runner'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { z } from 'zod'

/**
 * A five-step web Scenario run through the CLI with a scripted web
 * automation (no model, no browser). The first run seeds the Execution
 * cache; the second changes the selector behind step 3.
 */
const feature = `@pickle:id:spechandoff000000 @pickle:state:active
Feature: Checkout
  @pickle:id:scnhandoff0000000
  Scenario: Pay for the order
    Given I am on "/shop"
    When I click the cart button
    And I click the checkout button
    And I click the pay button
    Then the receipt is visible
`

const fakeFactory = `import { appendFile } from 'node:fs/promises'

const env = process.env

function literal(template) {
  return template.segments.map((segment) => segment.literal ?? '').join('')
}

// The step's own instruction; a hand-off appends the replayed steps after it.
function selectorFor(prompt) {
  prompt = prompt.split('\\n\\n')[0]
  if (prompt.includes('cart button')) return '#cart'
  if (prompt.includes('checkout button')) {
    return env.PICKLE_HANDOFF_CHECKOUT_SELECTOR ?? '#checkout'
  }
  if (prompt.includes('pay button')) return '#pay'
  return '#receipt'
}

function automation() {
  return {
    async navigate() {},
    async observe(prompt) {
      await appendFile(env.PICKLE_HANDOFF_OBSERVE_LOG, JSON.stringify(prompt) + '\\n')
      return [{ description: 'element', handle: { selector: selectorFor(prompt), method: 'click' } }]
    },
    async act() {
      return { success: false, message: 'act is not used by this fixture' }
    },
    async verify() {
      return { meetsExpectation: false, actualState: 'verify is not used' }
    },
    async compileAssertion() {
      return []
    },
    async executeInstruction(instruction) {
      const selector = instruction.locator ? literal(instruction.locator.selector) : undefined
      if (selector && selector === env.PICKLE_HANDOFF_STALE_SELECTOR) {
        return { success: false, actualState: 'not found', message: 'No element matches ' + selector }
      }
      return { success: true }
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async screenshot() {
      return new Uint8Array([137, 80, 78, 71])
    },
    async close() {},
  }
}

export default {
  webAutomationFactory: {
    async launch() {
      return {
        async openContext() {
          return automation()
        },
        async close() {},
      }
    },
  },
}
`

const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')

interface Project {
  root: string
  pickleHome: string
  observeLog: string
}

let project: Project
const directories: string[] = []

async function tempDirectory(name: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), `${name}-`))
  directories.push(directory)
  return directory
}

beforeAll(async () => {
  const root = await tempDirectory('pickle-handoff-project')
  const pickleHome = await tempDirectory('pickle-handoff-home')
  const logDirectory = await tempDirectory('pickle-handoff-log')
  await mkdir(join(root, 'features'))
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      applicationRevision: 'handoff-app-1',
      executionTargetProfiles: {
        web: { adapter: 'web', web: { baseUrl: 'https://app.test' } },
      },
    }),
  )
  await Bun.write(join(root, 'features/checkout.feature'), feature)
  await Bun.write(join(root, 'pickle.extensions.ts'), fakeFactory)
  project = {
    root,
    pickleHome,
    observeLog: join(logDirectory, 'observe.log'),
  }
})

afterAll(async () => {
  await Promise.all(
    directories.map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

async function runPickle(
  args: readonly string[],
  environment: Record<string, string> = {},
) {
  const bunPath = Bun.which('bun')
  if (!bunPath) throw new Error('Bun executable missing')
  const child = Bun.spawn({
    cmd: [bunPath, pickleCliPath, ...args],
    cwd: project.root,
    env: {
      ...Bun.env,
      CI: 'true',
      PICKLE_HOME: project.pickleHome,
      PICKLE_CACHE_ROOT: project.pickleHome,
      PICKLE_HANDOFF_OBSERVE_LOG: project.observeLog,
      ...environment,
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

function reporterResult(stdout: string): TestResult {
  const results = stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      const record = z
        .object({
          kind: z.string().optional(),
          result: testResultSchema.optional(),
        })
        .parse(JSON.parse(line))
      return record.kind === 'test-result' && record.result
        ? [record.result]
        : []
    })
  const [result, ...others] = results
  if (!result || others.length > 0) {
    throw new Error(`Expected one Test result, got ${results.length}`)
  }
  return result
}

async function cacheEntries() {
  const inspection = await runPickle(['cache', 'inspect'])
  expect(inspection.exitCode).toBe(0)
  return z
    .object({
      entries: z.array(
        z.object({ payloadDigest: z.string(), sourceRunId: z.string() }),
      ),
    })
    .parse(JSON.parse(inspection.stdout)).entries
}

async function observedPrompts(): Promise<string[]> {
  const file = Bun.file(project.observeLog)
  if (!(await file.exists())) return []
  return (await file.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => z.string().parse(JSON.parse(line)))
}

describe('step-level hand-off', () => {
  test('step 3 of 5 changes: Replay steps 1–2, hand off step 3, continue 4–5', async () => {
    const seed = await runPickle(['run', '--reporter', 'ndjson'])
    expect(seed.stderr).toBe('')
    expect(seed.exitCode).toBe(0)
    expect(finalScenarioAttempt(reporterResult(seed.stdout))).toMatchObject({
      state: 'passed',
      cacheOutcome: 'miss',
      cacheWrite: 'saved',
    })
    const seeded = await cacheEntries()
    expect(seeded).toHaveLength(1)
    await rm(project.observeLog, { force: true })

    const changed = await runPickle(
      ['run', '--reporter', 'ndjson', '--output', 'junit=out/results.xml'],
      {
        PICKLE_HANDOFF_STALE_SELECTOR: '#checkout',
        PICKLE_HANDOFF_CHECKOUT_SELECTOR: '#checkout-v2',
      },
    )

    expect(changed.exitCode).toBe(0)
    const result = reporterResult(changed.stdout)
    const attempt = finalScenarioAttempt(result)
    expect(result.state).toBe('passed')
    expect(result.attempts).toHaveLength(1)
    expect(attempt).toMatchObject({
      cacheOutcome: 'partial-hit',
      cacheWrite: 'unconfirmed',
      replayStop: {
        reason: 'target-not-found',
        stepIndex: 2,
        handoff: 'resumed',
      },
    })
    expect(attempt.inferenceCount).toBeGreaterThan(0)

    const descriptions = attempt.steps.map((step) =>
      step.resolvedActions.map((action) => action.description),
    )
    // Steps 1–2 replay from the cache.
    expect(descriptions[0]).toEqual(['Navigate to the cached URL'])
    expect(descriptions[1]).toEqual(['Click the cached locator'])
    // Step 3 is handed off and resolved again; steps 4–5 continue in
    // Adaptive mode.
    expect(descriptions[2]).toEqual(['Click the resolved locator'])
    expect(descriptions[3]).toEqual(['Click the resolved locator'])
    expect(descriptions[4]?.every((text) => !text.includes('cached'))).toBe(
      true,
    )

    // The repair is shown for review and the entry is not replaced.
    expect(attempt.repair?.steps).toEqual([
      {
        index: 2,
        cached: ['Click #checkout'],
        repaired: ['Click #checkout-v2'],
      },
    ])
    const after = await cacheEntries()
    expect(after.map(({ payloadDigest }) => payloadDigest)).toEqual(
      seeded.map(({ payloadDigest }) => payloadDigest),
    )

    // The agent is told which steps Replay already completed.
    const prompts = await observedPrompts()
    const checkout = prompts.find((prompt) =>
      prompt.includes('checkout button'),
    )
    expect(checkout).toContain(
      'Replay already completed these steps on the current page; do not ' +
        'repeat them:\n1. Given I am on "/shop"\n2. When I click the cart button',
    )
    // Steps 1–2 never reached the agent.
    const asked = prompts.map((prompt) => prompt.split('\n\n')[0])
    expect(asked.some((prompt) => prompt?.includes('cart button'))).toBe(false)
    expect(asked).toHaveLength(3)

    const junit = await Bun.file(join(project.root, 'out/results.xml')).text()
    expect(junit).toContain(
      '<property name="cache-write" value="unconfirmed"/>',
    )
    expect(junit).toContain(
      '<property name="replay-stop-reason" value="target-not-found"/>',
    )
  })
})
