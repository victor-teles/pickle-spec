import type {
  ReplayStopReason,
  ResolvedAction,
  StepExecution,
  StepExecutionContext,
} from '@pickle-spec/runner'
import {
  isApiStep,
  type ScenarioStep,
  type ScenarioVariableBinding,
  type VisualStep,
  visualStepOf,
} from '@pickle-spec/spec'
import { abortError, isAbortError } from '../adapter/automation/abort'
import type { WebAutomation } from '../adapter/automation/web-automation'
import type { WebAdapterOptions } from '../adapter/configuration/web-options'
import {
  capturedActionFromError,
  captureWebAction,
} from '../evidence/web-action-evidence'
import type { WebVisualInstruction } from './web-cache-schema'
import {
  parameterizeWebValue,
  type WebInstruction,
  type WebSecretResolver,
} from './web-execution-cache'
import { errorMessage } from './web-step'

type InstructionOrigin = 'cached' | 'resolved'

export function instructionDescription(
  instruction: WebInstruction,
  origin: InstructionOrigin,
): string {
  switch (instruction.kind) {
    case 'navigate':
      return `Navigate to the ${origin} URL`
    case 'click':
      return `Click the ${origin} locator`
    case 'fill':
      return `Fill the ${origin} locator`
    case 'type':
      return `Type into the ${origin} locator`
    case 'hover':
      return `Hover the ${origin} locator`
    case 'select-option':
      return `Select ${origin} option values`
    case 'wait-for':
      return `Wait for ${origin} locator to be ${instruction.state}`
    case 'match-screenshot':
      return `Compare the "${instruction.name}" screenshot`
    case 'api-step':
      return 'Run the API step without the browser'
    default:
      return `Assert ${instruction.kind}`
  }
}

export function resolvedInstructions(
  instructions: readonly WebInstruction[],
  origin: InstructionOrigin,
): ResolvedAction[] {
  return instructions.map((instruction) => ({
    description: instructionDescription(instruction, origin),
  }))
}

function isAssertion(instruction: WebInstruction): boolean {
  return (
    instruction.kind === 'exists' ||
    instruction.kind === 'visible' ||
    instruction.kind === 'hidden' ||
    instruction.kind === 'text-equals' ||
    instruction.kind === 'text-contains' ||
    instruction.kind === 'value-equals' ||
    instruction.kind === 'count-equals' ||
    instruction.kind === 'url-equals'
  )
}

/** The cached instruction a visual step compiles to; it holds only literals. */
export function visualInstruction(visual: VisualStep): WebVisualInstruction {
  const instruction: WebVisualInstruction = {
    kind: 'match-screenshot',
    name: visual.name,
    scope: visual.scope,
    mask: [...visual.mask],
    threshold: visual.threshold,
    maxDiffPixels: visual.maxDiffPixels,
  }
  if (visual.element !== undefined) instruction.element = visual.element
  return instruction
}

/** True when the instructions are exactly what the visual step compiles to now. */
function validVisualInstructions(
  substantive: readonly WebInstruction[],
  step: ScenarioStep,
): boolean {
  const parsed = visualStepOf(step)
  if (parsed?.kind !== 'visual' || substantive.length !== 1) return false
  return (
    JSON.stringify(substantive[0]) ===
    JSON.stringify(visualInstruction(parsed.visual))
  )
}

export function validInstructionsForStep(
  instructions: readonly WebInstruction[],
  step: ScenarioStep,
): boolean {
  if (instructions.length === 0) return false
  // The runner runs API steps; the marker is valid only on one.
  if (isApiStep(step)) {
    return instructions.length === 1 && instructions[0]?.kind === 'api-step'
  }
  if (instructions.some((instruction) => instruction.kind === 'api-step')) {
    return false
  }
  const substantive =
    instructions[0]?.kind === 'navigate' ? instructions.slice(1) : instructions
  if (
    visualStepOf(step) !== undefined ||
    substantive.some((instruction) => instruction.kind === 'match-screenshot')
  ) {
    return validVisualInstructions(substantive, step)
  }
  return step.type === 'outcome'
    ? substantive.length > 0 && substantive.every(isAssertion)
    : instructions.every((instruction) => !isAssertion(instruction))
}

/** Runs a visual comparison step; supplied by the web session. */
export type WebVisualStepRunner = (
  instruction: WebVisualInstruction,
  stepIndex: number,
  signal: AbortSignal | undefined,
) => Promise<StepExecution>

interface CreateInstructionExecutorInput {
  automation: WebAutomation
  baseUrl: string
  bindings: readonly ScenarioVariableBinding[]
  replay: boolean
  options: WebAdapterOptions
  secrets?: WebSecretResolver
  visual?: WebVisualStepRunner
}

export interface WebInstructionExecutor {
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
  setOrigin(origin: InstructionOrigin): void
  setStepContext(context: StepExecutionContext): void
  takePendingActions(): ResolvedAction[]
}

type DirectInstructionResult = {
  action?: ResolvedAction
  failure?: StepExecution
  /** Why a cached operation failed; absent for navigation and setup. */
  divergence?: CachedDivergence
}

type CachedDivergence = {
  reason: ReplayStopReason
  /** False when the operation certainly did not reach the page. */
  performed: boolean
}

const ambiguousTargetPattern = /strict mode violation|resolved to \d+ elements/i

/** Operations that change application state when repeated. */
function hasSideEffect(instruction: WebInstruction): boolean {
  return instruction.kind === 'click' || instruction.kind === 'type'
}

function failedDivergence(
  instruction: WebInstruction,
  result: { actualState?: string },
): CachedDivergence | undefined {
  if (instruction.kind === 'navigate') return undefined
  if (result.actualState === 'not found') {
    return { reason: 'target-not-found', performed: false }
  }
  if (instruction.kind === 'wait-for') {
    return { reason: 'end-state-mismatch', performed: false }
  }
  return { reason: 'action-failed', performed: true }
}

function thrownDivergence(
  instruction: WebInstruction,
  message: string,
): CachedDivergence | undefined {
  if (instruction.kind === 'navigate') return undefined
  return ambiguousTargetPattern.test(message)
    ? { reason: 'ambiguous-target', performed: false }
    : { reason: 'action-failed', performed: true }
}

/**
 * A cached step may resume on the current page only when repeating it
 * cannot repeat an application change: no click or type already ran in the
 * step, and the failing operation either did not run or is idempotent.
 */
function divergenceFields(
  instruction: WebInstruction,
  divergence: CachedDivergence,
  sideEffectRan: boolean,
): Pick<StepExecution, 'replayStopReason' | 'replayHandoff'> {
  const repeatable = !divergence.performed || !hasSideEffect(instruction)
  return {
    replayStopReason: divergence.reason,
    replayHandoff: !sideEffectRan && repeatable ? 'resume' : 'restart',
  }
}

class DirectWebInstructionExecutor implements WebInstructionExecutor {
  private navigated = false
  private instructionOrigin: InstructionOrigin
  private stepContext: StepExecutionContext | undefined
  private readonly pendingActions: ResolvedAction[] = []

  constructor(private readonly input: CreateInstructionExecutorInput) {
    this.instructionOrigin = input.replay ? 'cached' : 'resolved'
  }

  private failure(instruction: WebInstruction, message: string): StepExecution {
    return {
      state: 'failed',
      resolvedActions: [
        {
          description: instructionDescription(
            instruction,
            this.instructionOrigin,
          ),
        },
      ],
      message,
    }
  }

  private failurePrefix(): string {
    return this.instructionOrigin === 'cached'
      ? 'Replay diverged'
      : 'Deterministic web instruction failed'
  }

  private failedResultMessage(
    instruction: WebInstruction,
    result: { message?: string; actualState?: string },
  ): string {
    return (
      result.message ??
      `${this.failurePrefix()}: ${result.actualState ?? instruction.kind}`
    )
  }

  private unavailableInstruction(
    instruction: WebInstruction,
  ): DirectInstructionResult {
    return {
      failure: this.failure(
        instruction,
        `${this.failurePrefix()}: direct browser execution is unavailable`,
      ),
    }
  }

  private async executeDirect(
    instruction: WebInstruction,
    signal: AbortSignal | undefined,
  ): Promise<DirectInstructionResult> {
    if (!this.input.automation.executeInstruction) {
      return this.unavailableInstruction(instruction)
    }
    const executeInstruction = this.input.automation.executeInstruction.bind(
      this.input.automation,
    )
    try {
      const description = instructionDescription(
        instruction,
        this.instructionOrigin,
      )
      const stepContext = this.stepContext
      const captured = stepContext
        ? await captureWebAction({
            automation: this.input.automation,
            context: stepContext,
            description,
            options: this.input.options,
            perform: () =>
              executeInstruction(
                instruction,
                this.input.bindings,
                signal,
                this.input.secrets,
              ),
            outcome: (result) => ({
              state: result.success ? 'passed' : 'failed',
              message: result.message ?? result.actualState,
            }),
          })
        : {
            result: await executeInstruction(
              instruction,
              this.input.bindings,
              signal,
              this.input.secrets,
            ),
          }
      const action = { description, evidence: captured.evidence }
      if (captured.result.success) return { action }
      return {
        action,
        failure: {
          ...this.failure(
            instruction,
            this.failedResultMessage(instruction, captured.result),
          ),
          resolvedActions: [action],
        },
        divergence: failedDivergence(instruction, captured.result),
      }
    } catch (error) {
      if (isAbortError(error, signal)) throw abortError()
      const action = capturedActionFromError(error)
      return {
        action,
        failure: {
          ...this.failure(
            instruction,
            `${this.failurePrefix()}: ${errorMessage(error)}`,
          ),
          resolvedActions: action ? [action] : [],
        },
        divergence: thrownDivergence(instruction, errorMessage(error)),
      }
    }
  }

  async executeSequence(
    instructions: readonly WebInstruction[],
    signal: AbortSignal | undefined,
  ): Promise<StepExecution> {
    const resolvedActions = this.pendingActions.splice(0)
    let sideEffectRan = false
    for (const instruction of instructions) {
      if (instruction.kind === 'api-step') {
        return {
          state: 'failed',
          resolvedActions,
          message: 'API steps run in the runner, not in the browser session',
        }
      }
      if (instruction.kind === 'match-screenshot') {
        const visual = await this.executeVisual(instruction, signal)
        return {
          ...visual,
          resolvedActions: [...resolvedActions, ...visual.resolvedActions],
        }
      }
      const executed = await this.executeDirect(instruction, signal)
      if (executed.action) resolvedActions.push(executed.action)
      if (executed.failure) {
        const cached =
          this.instructionOrigin === 'cached' && executed.divergence
            ? divergenceFields(instruction, executed.divergence, sideEffectRan)
            : {}
        return { ...executed.failure, ...cached, resolvedActions }
      }
      if (instruction.kind === 'navigate') this.navigated = true
      sideEffectRan ||= hasSideEffect(instruction)
    }
    return { state: 'passed', resolvedActions }
  }

  /** Visual steps bypass action evidence and the model; a pixel result never diverges. */
  private executeVisual(
    instruction: WebVisualInstruction,
    signal: AbortSignal | undefined,
  ): Promise<StepExecution> {
    if (!this.input.visual) {
      return Promise.resolve(
        this.failure(
          instruction,
          'Visual comparison requires deterministic browser execution',
        ),
      )
    }
    return this.input.visual(
      instruction,
      this.stepContext?.stepIndex ?? 0,
      signal,
    )
  }

  async implicitNavigation(
    instructions: WebInstruction[],
    signal: AbortSignal | undefined,
    persist = true,
  ): Promise<StepExecution | undefined> {
    if (this.navigated) return undefined
    const url = parameterizeWebValue(this.input.baseUrl, this.input.bindings, {
      template: this.input.baseUrl,
    })
    if (!url) {
      return this.failure(
        {
          kind: 'navigate',
          url: { segments: [{ literal: this.input.baseUrl }] },
        },
        'Deterministic web instruction failed: base URL is not cacheable',
      )
    }
    const navigation: WebInstruction = { kind: 'navigate', url }
    const executed = await this.executeDirect(navigation, signal)
    if (executed.failure) return executed.failure
    if (executed.action) this.pendingActions.push(executed.action)
    if (persist) instructions.push(navigation)
    this.navigated = true
    return undefined
  }

  markNavigated(): void {
    this.navigated = true
  }

  setOrigin(origin: InstructionOrigin): void {
    this.instructionOrigin = origin
  }

  setStepContext(context: StepExecutionContext): void {
    this.stepContext = context
  }

  takePendingActions(): ResolvedAction[] {
    return this.pendingActions.splice(0)
  }
}

export function createWebInstructionExecutor(
  input: CreateInstructionExecutorInput,
): WebInstructionExecutor {
  return new DirectWebInstructionExecutor(input)
}
