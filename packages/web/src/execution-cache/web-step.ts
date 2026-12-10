import type { StepHandoff } from '@pickle-spec/runner'
import {
  isSecretName,
  type ScenarioStep,
  secretHandlePattern,
  stepSecretHandleNames,
} from '@pickle-spec/spec'

export { navigationTarget } from '@pickle-spec/spec'

/** Placeholder the model sees instead of a `<secret:NAME>` handle. */
export function secretPlaceholder(name: string): string {
  return `%${name}%`
}

/** Rewrites `<secret:NAME>` handles to `%NAME%` placeholders for the model. */
export function secretPrompt(prompt: string): string {
  return prompt.replaceAll(secretHandlePattern, (handle, name: string) =>
    isSecretName(name) ? secretPlaceholder(name) : handle,
  )
}

/** Well-formed secret names referenced by a step. */
export function stepSecretNames(step: ScenarioStep): string[] {
  return stepSecretHandleNames(step).filter(isSecretName)
}

export function promptFor(step: ScenarioStep): string {
  let prompt = step.text
  if (step.argument?.dataTable) {
    prompt += '\n\nWith the following data:\n'
    prompt += step.argument.dataTable.map((row) => row.join(' | ')).join('\n')
  }
  if (step.argument?.docString) prompt += `\n\n${step.argument.docString}`
  return prompt
}

export function observeInstruction(step: ScenarioStep): string {
  const prompt = promptFor(step)
  if (step.type === 'outcome') {
    return (
      'Find the elements, by type and visible label, that confirm this ' +
      `expectation. Do not click or type. Expectation: ${prompt}`
    )
  }
  return `Find the controls, by type and visible label, needed to: ${prompt}`
}

/**
 * Tells the agent that takes over a step from Replay which steps Replay
 * already completed on the current page. Secret handles become `%NAME%`
 * placeholders, as everywhere else the model reads step text.
 */
export function handoffInstruction(
  instruction: string,
  handoff?: StepHandoff,
): string {
  if (!handoff) return instruction
  const completed = handoff.replayedSteps
    .map((text, index) => `${index + 1}. ${text}`)
    .join('\n')
  const continuation = completed
    ? 'Replay already completed these steps on the current page; do not ' +
      `repeat them:\n${completed}`
    : 'Continue from the current page.'
  return secretPrompt(`${instruction}\n\n${continuation}`)
}

export function navigationUrl(baseUrl: string, target: string): string {
  if (/^https?:\/\//i.test(target)) return target
  if (target.startsWith('/')) return new URL(target, baseUrl).toString()
  return baseUrl
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
