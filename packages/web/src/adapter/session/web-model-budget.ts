import {
  createModelBudgetMeter,
  findModelBudgetExceeded,
  type OpenSessionInput,
  type ResolvedModelBudget,
  resolveModelBudget,
} from '@pickle-spec/runner'
import type { WebAutomation } from '../automation/web-automation'
import type { WebAdapterOptions } from '../configuration/web-options'

/** A WebAutomation that lists every member, optional ones as possibly undefined. */
type ForwardedAutomation = WebAutomation & {
  // Not `in keyof`, which would copy the optional modifiers.
  [Member in Extract<keyof WebAutomation, string>]: WebAutomation[Member]
}

/** The attempt's budget: `web.budget` with the Scenario's budget tags. */
export function webModelBudget(
  options: WebAdapterOptions,
  input: OpenSessionInput,
): ResolvedModelBudget {
  return resolveModelBudget(options.budget, input.scenario.tags, 'web.budget')
}

/**
 * Applies a model budget to every model call of `automation`. Calls and
 * agent steps are checked before the call; reported tokens after it. Other
 * members are forwarded unchanged.
 * Deterministic browser work (navigation, cached instructions, screenshots)
 * is never counted, so a Replay attempt consumes no budget.
 */
export function budgetedAutomation(
  automation: WebAutomation,
  budget: ResolvedModelBudget,
): WebAutomation {
  if (Object.keys(budget).length === 0) return automation
  const meter = createModelBudgetMeter(
    budget,
    () => automation.modelUsage?.().totalTokens,
  )
  async function metered<T>(
    call: () => Promise<T>,
    agentStep = false,
  ): Promise<T> {
    meter.beforeModelCall()
    if (agentStep) meter.beforeAgentStep()
    const result = await call()
    meter.afterModelCall()
    return result
  }
  const compileAssertion = automation.compileAssertion?.bind(automation)
  const exploreTurn = automation.exploreTurn?.bind(automation)
  // Every member is listed, so a new WebAutomation member fails to compile
  // here until it is forwarded or metered.
  const budgeted: ForwardedAutomation = {
    navigate: (...args) => automation.navigate(...args),
    observe: (...args) => metered(() => automation.observe(...args)),
    act: (...args) => metered(() => automation.act(...args), true),
    verify: (...args) => metered(() => automation.verify(...args)),
    compileAssertion:
      compileAssertion &&
      ((...args) => metered(() => compileAssertion(...args))),
    exploreTurn:
      exploreTurn && ((...args) => metered(() => exploreTurn(...args))),
    executeInstruction: automation.executeInstruction?.bind(automation),
    exportSessionState: automation.exportSessionState?.bind(automation),
    importSessionState: automation.importSessionState?.bind(automation),
    screenshot: (...args) => automation.screenshot(...args),
    captureVisual: automation.captureVisual?.bind(automation),
    summarizeTarget: automation.summarizeTarget?.bind(automation),
    // A snapshot reads the page's accessibility tree; it makes no model call.
    accessibilitySnapshot: automation.accessibilitySnapshot?.bind(automation),
    startRecording: automation.startRecording?.bind(automation),
    stopRecording: automation.stopRecording?.bind(automation),
    readIsolationState: () => automation.readIsolationState(),
    modelUsage: automation.modelUsage?.bind(automation),
    consumeEvidence: automation.consumeEvidence?.bind(automation),
    close: () => automation.close(),
  }
  return budgeted
}

/** Rethrows a budget error so the runner records `budget-exceeded`. */
export function rethrowModelBudgetExceeded(cause: unknown): void {
  const exceeded = findModelBudgetExceeded(cause)
  if (exceeded) throw exceeded
}
