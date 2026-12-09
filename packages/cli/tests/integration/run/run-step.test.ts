import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { requiredValue } from '../../../src/required-value'

const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')

/** A step adapter that reports each step it executes. */
const extensionsSource = `
export default {
  adapter: {
    async openSession() {
      return {
        async executeStep(step) {
          console.error('EXECUTED ' + step.text)
          return { state: 'passed', resolvedActions: [] }
        },
        async close() {},
      }
    },
  },
}
`

const cartFeature = `@pickle:id:specstepthrough01 @pickle:state:active
Feature: Cart
  @pickle:id:scnstepaddit01
  Scenario: Add item
    Given an empty cart
    Then the cart has one item

  @pickle:id:scnstepremov01
  Scenario: Remove item
    Given a cart with one item
    Then the cart is empty
`

let workspace: string

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-run-step-'))
  await Bun.write(
    join(workspace, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfile: { id: 'deterministic' },
    }),
  )
  await Bun.write(join(workspace, 'pickle.extensions.ts'), extensionsSource)
  await Bun.write(join(workspace, 'features/cart.feature'), cartFeature)
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

function environment(extra: Record<string, string> = {}) {
  const { CI: _ci, ...inherited } = Bun.env
  return {
    ...inherited,
    NO_COLOR: '1',
    PICKLE_HOME: join(workspace, 'pickle-home'),
    ...extra,
  }
}

/** Runs `pickle run` in a pseudo-terminal and answers its prompts. */
function stepThrough(args: string[] = []) {
  let output = ''
  const decoder = new TextDecoder()
  const child = Bun.spawn({
    cmd: [requiredValue(Bun.which('bun')), pickleCliPath, 'run', ...args],
    cwd: workspace,
    env: environment(),
    terminal: {
      cols: 200,
      data(_terminal, data) {
        output += decoder.decode(data)
      },
    },
  })
  const terminal = requiredValue(child.terminal)
  async function waitFor(text: string, occurrence = 1): Promise<void> {
    const deadline = Date.now() + 20_000
    while (output.split(text).length - 1 < occurrence) {
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for "${text}" in:\n${output}`)
      }
      await Bun.sleep(20)
    }
  }
  return {
    output: () => output.replaceAll('\r', ''),
    waitFor,
    answer: (line: string) => terminal.write(`${line}\n`),
    exited: child.exited,
  }
}

async function pickle(args: string[], extra: Record<string, string> = {}) {
  const child = Bun.spawn({
    cmd: [requiredValue(Bun.which('bun')), pickleCliPath, 'run', ...args],
    cwd: workspace,
    env: environment(extra),
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  void child.stdin.end()
  const [exitCode, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ])
  return { exitCode, stderr }
}

describe.skipIf(process.platform === 'win32')('pickle run --step', () => {
  test('pauses before each step and continues on Enter', async () => {
    const run = stepThrough(['--step', '--scenario', 'Add item'])
    await run.waitFor('STEP 1/2 Given an empty cart')
    expect(run.output()).not.toContain('EXECUTED')
    run.answer('')
    await run.waitFor('STEP 2/2 Then the cart has one item')
    expect(run.output()).toContain('EXECUTED an empty cart')
    expect(run.output()).not.toContain('EXECUTED the cart has one item')
    run.answer('c')
    expect(await run.exited).toBe(0)
    expect(run.output()).toContain('EXECUTED the cart has one item')
  }, 30_000)

  test('s runs the rest of the Test run without pausing', async () => {
    const run = stepThrough(['--step'])
    await run.waitFor('STEP 1/2')
    run.answer('s')
    expect(await run.exited).toBe(0)
    const output = run.output()
    expect(output).toContain('Running the rest without pausing.')
    expect(output.match(/STEP \d\/2/g)).toHaveLength(1)
    expect(output).toContain('EXECUTED the cart is empty')
  }, 30_000)

  test('a aborts the Test run and exits 130', async () => {
    const run = stepThrough(['--step', '--scenario', 'Add item'])
    await run.waitFor('STEP 1/2')
    run.answer('a')
    expect(await run.exited).toBe(130)
    expect(run.output()).toContain('Aborting the Test run.')
    expect(run.output()).not.toContain('EXECUTED')
  }, 30_000)

  test('refuses piped stdin, CI, --watch, and concurrency above 1', async () => {
    const piped = await pickle(['--step'])
    expect(piped.exitCode).toBe(2)
    expect(piped.stderr).toContain('stdin is not a TTY')

    const ci = await pickle(['--step'], { CI: 'true' })
    expect(ci.exitCode).toBe(2)
    expect(ci.stderr).toContain('cannot run in CI')

    const watch = await pickle(['--step', '--watch'])
    expect(watch.exitCode).toBe(2)
    expect(watch.stderr).toContain('--watch')

    const concurrent = await pickle(['--step', '-j', '2'])
    expect(concurrent.exitCode).toBe(2)
    expect(concurrent.stderr).toContain('--concurrency')
  }, 30_000)
})
