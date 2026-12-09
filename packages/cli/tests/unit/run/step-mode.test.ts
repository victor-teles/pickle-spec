import { PassThrough } from 'node:stream'
import type { StepGateContext } from '@pickle-spec/runner'
import { describe, expect, test, vi } from 'vitest'
import {
  assertStepModeAvailable,
  createStepPrompter,
  parseStepAnswer,
  stepModeRunInput,
} from '../../../src/run/step-mode'

function step(stepIndex: number): StepGateContext {
  return {
    specificationUri: 'features/cart.feature',
    scenarioName: 'Add item',
    executionTargetProfileId: 'chrome',
    attempt: 1,
    stepIndex,
    stepCount: 2,
    stepText: stepIndex === 0 ? 'Given an empty cart' : 'Then it has one item',
  }
}

function prompter() {
  const input = new PassThrough()
  const output = new PassThrough()
  let written = ''
  output.on('data', (chunk) => {
    written += String(chunk)
  })
  const onAbort = vi.fn()
  const created = createStepPrompter({ input, output, onAbort })
  return { ...created, input, onAbort, written: () => written }
}

/** Lets the readline interface deliver a written line. */
function answer(input: PassThrough, line: string): Promise<void> {
  input.write(`${line}\n`)
  return new Promise((resolve) => setImmediate(resolve))
}

describe('--step answers', () => {
  test.each([
    ['', 'continue'],
    ['c', 'continue'],
    [' Continue ', 'continue'],
    ['s', 'skip'],
    ['a', 'abort'],
    ['q', 'abort'],
    ['x', undefined],
  ])('parses %j as %s', (line, expected) => {
    expect(parseStepAnswer(line)).toBe(expected)
  })
})

describe('--step availability', () => {
  test('allows an interactive terminal outside CI', () => {
    expect(() =>
      assertStepModeAvailable({ step: true }, { interactive: true, env: {} }),
    ).not.toThrow()
  })

  test('refuses CI, piped stdin, and concurrency above 1', () => {
    expect(() =>
      assertStepModeAvailable(
        { step: true },
        { interactive: true, env: { CI: 'true' } },
      ),
    ).toThrow('cannot run in CI')
    expect(() =>
      assertStepModeAvailable({ step: true }, { interactive: false, env: {} }),
    ).toThrow('stdin is not a TTY')
    expect(() =>
      assertStepModeAvailable(
        { step: true, concurrency: 2 },
        { interactive: true, env: {} },
      ),
    ).toThrow('--concurrency')
  })

  test('ignores everything without --step', () => {
    expect(() =>
      assertStepModeAvailable(
        { concurrency: 4 },
        { interactive: false, env: { CI: '1' } },
      ),
    ).not.toThrow()
  })

  test('implies a headed browser and one Scenario at a time', () => {
    expect(
      stepModeRunInput({ selection: {}, step: true, concurrency: 1 }),
    ).toMatchObject({ headed: true, concurrency: 1 })
    expect(stepModeRunInput({ selection: {} })).toEqual({ selection: {} })
  })
})

describe('--step prompter', () => {
  test('prompts before each step and continues one step at a time', async () => {
    const prompt = prompter()
    const first = prompt.gate.beforeStep(step(0))
    expect(prompt.written()).toContain('STEP 1/2 Given an empty cart')
    expect(prompt.written()).toContain('features/cart.feature › Add item')
    await answer(prompt.input, '')
    await first
    const second = prompt.gate.beforeStep(step(1))
    expect(prompt.written()).toContain('STEP 2/2 Then it has one item')
    await answer(prompt.input, 'c')
    await second
    expect(prompt.onAbort).not.toHaveBeenCalled()
    prompt.close()
  })

  test('repeats the hint for an unknown answer', async () => {
    const prompt = prompter()
    const first = prompt.gate.beforeStep(step(0))
    await answer(prompt.input, 'x')
    expect(prompt.written()).toContain('Unknown answer "x"')
    expect(prompt.gate.state().waiting).toHaveLength(1)
    await answer(prompt.input, 'c')
    await first
    prompt.close()
  })

  test('skip runs the rest without pausing', async () => {
    const prompt = prompter()
    const first = prompt.gate.beforeStep(step(0))
    await answer(prompt.input, 's')
    await first
    await prompt.gate.beforeStep(step(1))
    expect(prompt.written()).not.toContain('STEP 2/2')
    expect(prompt.gate.state().paused).toBe(false)
    expect(prompt.onAbort).not.toHaveBeenCalled()
  })

  test('abort and end of input abort the Test run', async () => {
    const aborted = prompter()
    void aborted.gate.beforeStep(step(0))
    await answer(aborted.input, 'a')
    expect(aborted.onAbort).toHaveBeenCalledTimes(1)

    const ended = prompter()
    void ended.gate.beforeStep(step(0))
    ended.input.end()
    await new Promise((resolve) => setImmediate(resolve))
    expect(ended.onAbort).toHaveBeenCalledTimes(1)
    expect(ended.written()).toContain('Input ended')
  })
})
