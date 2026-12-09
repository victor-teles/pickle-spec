import type {
  ExecutionCacheUncacheableReason,
  OpenSessionInput,
  ResolvedAction,
  StepExecution,
  StepExecutionContext,
} from '@pickle-spec/runner'
import {
  type ScenarioStep,
  type VisualStepParse,
  visualStepOf,
} from '@pickle-spec/spec'
import type { WebAutomation } from '../adapter/automation/web-automation'
import type { WebAdapterOptions } from '../adapter/configuration/web-options'
import { captureWebAction } from '../evidence/web-action-evidence'
import { visualInstruction } from './web-cache-instructions'
import {
  compileAssertionDrafts,
  definedInstructions,
  executeObservedActions,
  observeActions,
  observeOnce,
  verificationExecution,
} from './web-adaptive-operations'
import {
  compileObservedOutcomes,
  compileObservedWebAction,
  compileWebAssertion,
  compileWebNavigation,
  instructionCoversStepSecrets,
  instructionCoversStepVariables,
  parseObservedActionPayload,
  stepVariableNames,
  type WebExecutionCachePayload,
  type WebInstruction,
} from './web-execution-cache'
import {
  handoffInstruction,
  navigationTarget,
  navigationUrl,
  observeInstruction,
  promptFor,
  secretPrompt,
  stepSecretNames,
} from './web-step'

const neverToAgent = 'Pickle Spec never sends secret values to the agent.'

function secretBindingFailure(secretNames: readonly string[]): StepExecution {
  const handles = secretNames.map((name) => `<secret:${name}>`).join(', ')
  return {
    state: 'failed',
    resolvedActions: [],
    message: `Could not bind ${handles} to a deterministic input action. ${neverToAgent}`,
  }
}

function secretPlacementFailure(secretNames: readonly string[]): StepExecution {
  const handles = secretNames.map((name) => `<secret:${name}>`).join(', ')
  return {
    state: 'failed',
    resolvedActions: [],
    message:
      `${handles} cannot be used in a navigation or outcome step. ` +
      `Use it in a context or action step. ${neverToAgent}`,
  }
}

type WebInstructionRuntime = {
  executeSequence(
    instructions: readonly WebInstruction[],
    signal: AbortSignal | undefined,
  ): Promise<StepExecution>
  implicitNavigation(
    instructions: WebInstruction[],
    signal: AbortSignal | undefined,
    persist?: boolean,
  ): Promise<StepExecution | undefined>
  markNavigated(): void
  takePendingActions(): ResolvedAction[]
}

interface CreateAdaptiveRuntimeInput {
  input: OpenSessionInput
  options: WebAdapterOptions
  automation: WebAutomation
  executor: WebInstructionRuntime
  compiledSteps: Array<WebExecutionCachePayload['steps'][number] | undefined>
  inference: { count: number }
  uncacheable: { reason?: ExecutionCacheUncacheableReason }
}

interface WebAdaptiveRuntime {
  executeStep(
    step: ScenarioStep,
    prompt: string,
    context: StepExecutionContext,
    signal: AbortSignal | undefined,
  ): Promise<StepExecution>
}

class AdaptiveWebRuntime implements WebAdaptiveRuntime {
  private readonly runtimeBindings

  constructor(private readonly context: CreateAdaptiveRuntimeInput) {
    this.runtimeBindings = context.input.runtimeBindings ?? []
  }

  private async executeCompiledStep(
    instructions: WebInstruction[],
    executableInstructions: readonly WebInstruction[],
    index: number,
    signal: AbortSignal | undefined,
  ): Promise<StepExecution> {
    const result = await this.context.executor.executeSequence(
      executableInstructions,
      signal,
    )
    if (
      result.state === 'passed' &&
      this.context.uncacheable.reason === undefined
    ) {
      this.context.compiledSteps[index] = { instructions }
    }
    return {
      ...result,
      resolvedActions: result.resolvedActions,
    }
  }

  private async adaptiveNavigation(
    templateStep: ScenarioStep,
    target: string,
    index: number,
    context: StepExecutionContext,
    signal: AbortSignal | undefined,
  ): Promise<StepExecution> {
    const url = navigationUrl(this.context.options.baseUrl, target)
    const templateTarget = navigationTarget(promptFor(templateStep))
    const instruction = templateTarget
      ? compileWebNavigation(
          this.context.options.baseUrl,
          target,
          templateTarget,
          this.runtimeBindings,
        )
      : undefined
    if (
      instruction &&
      instructionCoversStepVariables([instruction], templateStep)
    ) {
      return this.executeCompiledStep(
        [instruction],
        [instruction],
        index,
        signal,
      )
    }
    this.context.uncacheable.reason = 'bound-parameter-value'
    const captured = await captureWebAction({
      automation: this.context.automation,
      context,
      description: `Navigate to ${url}`,
      options: this.context.options,
      perform: () => this.context.automation.navigate(url, signal),
      outcome: () => ({ state: 'passed' }),
    })
    this.context.executor.markNavigated()
    return {
      state: 'passed',
      resolvedActions: [
        { description: `Navigate to ${url}`, evidence: captured.evidence },
      ],
    }
  }

  private usableInstructions(
    compiled: WebInstruction[] | undefined,
    templateStep: ScenarioStep,
  ): WebInstruction[] | undefined {
    if (!compiled || compiled.length === 0) return undefined
    return instructionCoversStepVariables(compiled, templateStep)
      ? compiled
      : undefined
  }

  private async compileObservedOutcomeInstructions(
    step: ScenarioStep,
    prompt: string,
    templateStep: ScenarioStep,
    signal: AbortSignal | undefined,
  ): Promise<WebInstruction[] | undefined> {
    if (stepVariableNames(templateStep).length > 0) return undefined
    const actions = await observeOnce(
      this.context.automation,
      observeInstruction(step),
      signal,
      () => this.context.inference.count++,
    )
    return this.usableInstructions(
      compileObservedOutcomes(actions, prompt, this.runtimeBindings),
      templateStep,
    )
  }

  private async compileExtractedOutcomeInstructions(
    prompt: string,
    templateStep: ScenarioStep,
    signal: AbortSignal | undefined,
  ): Promise<WebInstruction[] | undefined> {
    this.context.inference.count++
    const drafts = await compileAssertionDrafts(
      this.context.automation,
      prompt,
      signal,
    )
    const compiled = drafts.map((draft) =>
      compileWebAssertion(draft, this.runtimeBindings),
    )
    const usable = definedInstructions(compiled)
      ? this.usableInstructions(compiled, templateStep)
      : undefined
    if (usable) return usable
    if (drafts.length > 0)
      this.context.uncacheable.reason = 'bound-parameter-value'
    return undefined
  }

  private async adaptiveOutcome(
    step: ScenarioStep,
    prompt: string,
    templateStep: ScenarioStep,
    index: number,
    signal: AbortSignal | undefined,
    context: StepExecutionContext,
  ): Promise<StepExecution> {
    const instructions: WebInstruction[] = []
    const navigationFailure = await this.context.executor.implicitNavigation(
      instructions,
      signal,
    )
    if (navigationFailure) return navigationFailure
    const compiled =
      (await this.compileObservedOutcomeInstructions(
        step,
        prompt,
        templateStep,
        signal,
      )) ??
      (await this.compileExtractedOutcomeInstructions(
        prompt,
        templateStep,
        signal,
      ))
    if (compiled) {
      instructions.push(...compiled)
      return this.executeCompiledStep(instructions, compiled, index, signal)
    }
    if (this.context.uncacheable.reason === undefined) {
      this.context.uncacheable.reason = 'non-deterministic-assertion'
    }
    this.context.inference.count++
    const description = `Verify: ${prompt}`
    const captured = await captureWebAction({
      automation: this.context.automation,
      context,
      description,
      options: this.context.options,
      perform: () => this.context.automation.verify(prompt, signal),
      outcome: (result) => ({
        state: result.meetsExpectation ? 'passed' : 'failed',
        message: result.meetsExpectation ? undefined : result.actualState,
      }),
    })
    const execution = verificationExecution(
      prompt,
      captured.result.meetsExpectation,
      captured.result.actualState,
    )
    return {
      ...execution,
      resolvedActions: [
        ...this.context.executor.takePendingActions(),
        ...execution.resolvedActions.map((action) => ({
          ...action,
          evidence: captured.evidence,
        })),
      ],
    }
  }

  /**
   * Binds a step's secret handles to deterministic input actions. The model
   * sees only `%NAME%` placeholders; when the observed actions do not cover
   * every handle the step fails, and it is never handed to `act`.
   */
  private async adaptiveSecretAction(
    prompt: string,
    templateStep: ScenarioStep,
    secretNames: readonly string[],
    index: number,
    signal: AbortSignal | undefined,
  ): Promise<StepExecution> {
    const instructions: WebInstruction[] = []
    const navigationFailure = await this.context.executor.implicitNavigation(
      instructions,
      signal,
    )
    if (navigationFailure) return navigationFailure
    const actions = await observeActions(
      this.context.automation,
      secretPrompt(prompt),
      signal,
      () => this.context.inference.count++,
      { secretNames },
    )
    const compiled = actions.map((action) => {
      const payload = parseObservedActionPayload(action.handle)
      return payload
        ? compileObservedWebAction(payload, this.runtimeBindings, secretNames)
        : undefined
    })
    if (
      actions.length > 0 &&
      definedInstructions(compiled) &&
      instructionCoversStepVariables(compiled, templateStep) &&
      instructionCoversStepSecrets(compiled, templateStep)
    ) {
      instructions.push(...compiled)
      return this.executeCompiledStep(instructions, compiled, index, signal)
    }
    this.context.uncacheable.reason = 'non-deterministic-action'
    const failure = secretBindingFailure(secretNames)
    const pendingActions = this.context.executor.takePendingActions()
    return { ...failure, resolvedActions: pendingActions }
  }

  private async adaptiveAction(
    prompt: string,
    templateStep: ScenarioStep,
    index: number,
    signal: AbortSignal | undefined,
    context: StepExecutionContext,
  ): Promise<StepExecution> {
    const secretNames = stepSecretNames(templateStep)
    if (secretNames.length > 0) {
      return this.adaptiveSecretAction(
        prompt,
        templateStep,
        secretNames,
        index,
        signal,
      )
    }
    const instructions: WebInstruction[] = []
    const navigationFailure = await this.context.executor.implicitNavigation(
      instructions,
      signal,
    )
    if (navigationFailure) return navigationFailure
    const actions = await observeActions(
      this.context.automation,
      prompt,
      signal,
      () => this.context.inference.count++,
    )
    const compiled = actions.map((action) => {
      const payload = parseObservedActionPayload(action.handle)
      return payload
        ? compileObservedWebAction(payload, this.runtimeBindings)
        : undefined
    })
    if (
      actions.length > 0 &&
      definedInstructions(compiled) &&
      instructionCoversStepVariables(compiled, templateStep)
    ) {
      instructions.push(...compiled)
      return this.executeCompiledStep(instructions, compiled, index, signal)
    }
    this.context.uncacheable.reason = 'non-deterministic-action'
    const execution = await executeObservedActions(
      this.context.automation,
      actions,
      context,
      this.context.options,
      signal,
      () => this.context.inference.count++,
    )
    const pendingActions = this.context.executor.takePendingActions()
    return pendingActions.length > 0
      ? {
          ...execution,
          resolvedActions: [...pendingActions, ...execution.resolvedActions],
        }
      : execution
  }

  /**
   * A visual step compiles to a cached `match-screenshot` instruction without
   * the model, so Adaptive mode and Replay run the same comparison.
   */
  private async adaptiveVisual(
    parsed: VisualStepParse,
    index: number,
    signal: AbortSignal | undefined,
  ): Promise<StepExecution> {
    if (parsed.kind === 'invalid') {
      this.context.uncacheable.reason ??= 'non-deterministic-assertion'
      return { state: 'failed', resolvedActions: [], message: parsed.message }
    }
    const instructions: WebInstruction[] = []
    const navigationFailure = await this.context.executor.implicitNavigation(
      instructions,
      signal,
    )
    if (navigationFailure) return navigationFailure
    const compiled = visualInstruction(parsed.visual)
    instructions.push(compiled)
    return this.executeCompiledStep(instructions, [compiled], index, signal)
  }

  executeStep(
    step: ScenarioStep,
    prompt: string,
    context: StepExecutionContext,
    signal: AbortSignal | undefined,
  ): Promise<StepExecution> {
    const visual = visualStepOf(context.templateStep)
    if (visual) return this.adaptiveVisual(visual, context.stepIndex, signal)
    const target = navigationTarget(prompt)
    const secretNames = stepSecretNames(context.templateStep)
    if (secretNames.length > 0 && (target || step.type === 'outcome')) {
      this.context.uncacheable.reason = 'non-deterministic-action'
      return Promise.resolve(secretPlacementFailure(secretNames))
    }
    if (target) {
      return this.adaptiveNavigation(
        context.templateStep,
        target,
        context.stepIndex,
        context,
        signal,
      )
    }
    return step.type === 'outcome'
      ? this.adaptiveOutcome(
          step,
          prompt,
          context.templateStep,
          context.stepIndex,
          signal,
          context,
        )
      : this.adaptiveAction(
          handoffInstruction(observeInstruction(step), context.handoff),
          context.templateStep,
          context.stepIndex,
          signal,
          context,
        )
  }
}

export function createWebAdaptiveRuntime(
  input: CreateAdaptiveRuntimeInput,
): WebAdaptiveRuntime {
  return new AdaptiveWebRuntime(input)
}
