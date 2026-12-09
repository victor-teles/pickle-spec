import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import {
  createPauseGate,
  type PauseGate,
  type StepGateContext,
} from '@pickle-spec/runner'
import type { RunCommandInput } from '../command-inputs'
import { isContinuousIntegration } from '../execution-cache/project-cache'

export type StepAnswer = 'continue' | 'skip' | 'abort'

const answerHint =
  'Enter continue · s run the rest without pausing · a abort › '

export function parseStepAnswer(line: string): StepAnswer | undefined {
  const answer = line.trim().toLowerCase()
  if (answer === '' || answer === 'c' || answer === 'continue') {
    return 'continue'
  }
  if (answer === 's' || answer === 'skip') return 'skip'
  if (answer === 'a' || answer === 'q' || answer === 'abort') return 'abort'
  return undefined
}

/**
 * Refuses `--step` where nobody can answer its prompts. The CLI reports the
 * thrown error and exits 2.
 */
export function assertStepModeAvailable(
  args: Pick<RunCommandInput, 'step' | 'concurrency'>,
  terminal: {
    interactive: boolean
    env?: Record<string, string | undefined>
  },
): void {
  if (!args.step) return
  if ((args.concurrency ?? 1) > 1) {
    throw new Error(
      '--step runs one Scenario at a time and cannot be combined with --concurrency above 1',
    )
  }
  if (isContinuousIntegration(terminal.env)) {
    throw new Error('--step waits for input and cannot run in CI (CI is set)')
  }
  if (!terminal.interactive) {
    throw new Error('--step needs an interactive terminal; stdin is not a TTY')
  }
}

/** `--step` shows the browser and runs one Scenario at a time. */
export function stepModeRunInput<Input extends RunCommandInput>(
  args: Input,
): Input {
  return args.step ? { ...args, headed: true, concurrency: 1 } : args
}

function stepLines(context: StepGateContext): string[] {
  const attempt = context.attempt > 1 ? ` · attempt ${context.attempt}` : ''
  return [
    `STEP ${context.stepIndex + 1}/${context.stepCount} ${context.stepText}`,
    `     ${context.specificationUri} › ${context.scenarioName} · ${context.executionTargetProfileId}${attempt}`,
  ]
}

export interface StepPrompter {
  gate: PauseGate
  /** Stops reading answers; call when the Test run ends. */
  close(): void
}

/**
 * Pauses before every step and asks what to do next. End of input aborts,
 * because no later answer can arrive.
 */
export function createStepPrompter(options: {
  input: Readable
  output: Writable
  onAbort(): void
}): StepPrompter {
  const lines = createInterface({ input: options.input, terminal: false })
  let prompting = false
  let closed = false

  function write(text: string): void {
    options.output.write(text)
  }

  function close(): void {
    if (closed) return
    closed = true
    lines.close()
  }

  function answer(choice: StepAnswer): void {
    prompting = false
    if (choice === 'continue') {
      gate.step()
      return
    }
    if (choice === 'skip') {
      write('Running the rest without pausing.\n')
      close()
      gate.resume()
      return
    }
    write('Aborting the Test run.\n')
    close()
    options.onAbort()
  }

  const gate = createPauseGate({
    paused: true,
    onChange(state) {
      const next = state.waiting[0]
      if (prompting || closed || !state.paused || !next) return
      prompting = true
      write(`${stepLines(next).join('\n')}\n${answerHint}`)
    },
  })

  lines.on('line', (line) => {
    if (!prompting) return
    const choice = parseStepAnswer(line)
    if (choice) answer(choice)
    else write(`Unknown answer "${line.trim()}". ${answerHint}`)
  })
  lines.on('close', () => {
    if (closed) return
    closed = true
    write('\nInput ended; aborting the Test run.\n')
    options.onAbort()
  })

  return { gate, close }
}
