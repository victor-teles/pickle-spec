import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ExplorationFinding,
  ExplorationStopReason,
} from '@pickle-spec/runner'
import { abortError, withAbort } from '../adapter/automation/abort'
import type {
  WebAutomation,
  WebObservedAction,
} from '../adapter/automation/web-automation'
import type { ExplorationGuard } from './exploration-guard'
import {
  explorationFocusPaths,
  explorationTurnSchema,
  type WebExplorationTurn,
  type WebExplorationTurnRequest,
} from './exploration-turn'

export const defaultExplorationMaxSteps = 20
export const defaultExplorationTimeoutMs = 300_000
const maxFindings = 20

/** One recorded exploration step: the start page or one model-chosen action. */
export interface WebExplorationStep {
  index: number
  /** What the step did, as a reader would describe it. */
  text: string
  state: 'passed' | 'failed' | 'blocked'
  message?: string
  startedAt: string
  finishedAt: string
  /** PNG of the page after the step, when one could be captured. */
  screenshotPath?: string
  url?: string
}

export interface WebExplorationResult {
  steps: WebExplorationStep[]
  findings: ExplorationFinding[]
  stopReason: ExplorationStopReason
  /** Model calls made: one per turn plus one per resolved action. */
  inferenceCount: number
  /** Why the exploration stopped with `error`. */
  message?: string
}

export interface ExploreWebApplicationInput {
  automation: WebAutomation
  /** Full base URL to open first. */
  baseUrl: string
  /** Base URL as the model may see it (credentials, query, fragment removed). */
  modelBaseUrl: string
  goal?: string
  /**
   * Changed file paths passed to the model as a focus hint (names only,
   * capped at 50). The explorer may still go anywhere in the application.
   */
  focusPaths?: readonly string[]
  maxSteps?: number
  timeoutMs?: number
  signal?: AbortSignal
  guard: ExplorationGuard
  /** Directory for step screenshots; created when missing. */
  screenshotDirectory: string
  onStep?: (step: WebExplorationStep) => void | Promise<void>
  onInference?: (count: number) => void | Promise<void>
  now?: () => Date
}

interface ExplorationState {
  input: ExploreWebApplicationInput
  steps: WebExplorationStep[]
  findings: ExplorationFinding[]
  history: string[]
  /** Actions that ran, for steps to reproduce. */
  performed: string[]
  inferenceCount: number
  signal: AbortSignal
}

function normalizedTitle(title: string): string {
  return title.trim().toLowerCase().replaceAll(/\s+/g, ' ')
}

function startPath(baseUrl: string): string {
  try {
    const url = new URL(baseUrl)
    return `${url.pathname}${url.search}` || '/'
  } catch {
    return baseUrl
  }
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

async function inferred(state: ExplorationState): Promise<void> {
  const current = state
  current.inferenceCount += 1
  await state.input.onInference?.(current.inferenceCount)
}

async function capture(
  state: ExplorationState,
  index: number,
): Promise<string | undefined> {
  try {
    const png = await withAbort(
      state.input.automation.screenshot({ format: 'png', fullPage: false }),
      state.signal,
    )
    const path = join(
      state.input.screenshotDirectory,
      `step-${String(index + 1).padStart(3, '0')}.png`,
    )
    await Bun.write(path, png)
    return path
  } catch (cause) {
    if (state.signal.aborted) throw cause
    return undefined
  }
}

async function location(state: ExplorationState): Promise<string | undefined> {
  try {
    const target = await state.input.automation.summarizeTarget?.()
    return target?.location
  } catch {
    return undefined
  }
}

async function record(
  state: ExplorationState,
  step: Omit<WebExplorationStep, 'index' | 'screenshotPath' | 'url'>,
): Promise<WebExplorationStep> {
  const index = state.steps.length
  const recorded: WebExplorationStep = {
    ...step,
    index,
    screenshotPath: await capture(state, index),
    url: await location(state),
  }
  state.steps.push(recorded)
  await state.input.onStep?.(recorded)
  return recorded
}

function addFindings(state: ExplorationState, turn: WebExplorationTurn): void {
  const latest = state.steps.at(-1)
  const known = new Set(
    state.findings.map((finding) => normalizedTitle(finding.title)),
  )
  for (const finding of turn.findings) {
    if (state.findings.length >= maxFindings) return
    const key = normalizedTitle(finding.title)
    if (known.has(key)) continue
    known.add(key)
    state.findings.push({
      id: `f${state.findings.length + 1}`,
      title: finding.title,
      severity: finding.severity,
      expected: finding.expected,
      actual: finding.actual,
      url: latest?.url,
      stepsToReproduce: [
        `Open ${startPath(state.input.baseUrl)}`,
        ...state.performed,
      ],
      stepIndex: latest?.index ?? 0,
    })
  }
}

function turnRequest(
  state: ExplorationState,
  turn: number,
  maxTurns: number,
): WebExplorationTurnRequest {
  const request: WebExplorationTurnRequest = {
    goal: state.input.goal,
    baseUrl: state.input.modelBaseUrl,
    turn,
    maxTurns,
    history: [...state.history],
    reported: state.findings.map((finding) => finding.title),
  }
  const focusPaths = explorationFocusPaths(state.input.focusPaths)
  if (focusPaths) request.focusPaths = focusPaths
  return request
}

type NextTurn =
  | { kind: 'turn'; turn: WebExplorationTurn }
  | { kind: 'invalid'; message: string }

async function nextTurn(
  state: ExplorationState,
  request: WebExplorationTurnRequest,
): Promise<NextTurn> {
  const automation = state.input.automation
  if (!automation.exploreTurn) {
    throw new Error(
      'The web automation factory does not implement exploreTurn, so it cannot explore',
    )
  }
  const raw = await withAbort(
    automation.exploreTurn(request, state.signal),
    state.signal,
  )
  await inferred(state)
  const parsed = explorationTurnSchema.safeParse(raw)
  if (parsed.success) return { kind: 'turn', turn: parsed.data }
  const issue = parsed.error.issues[0]
  return {
    kind: 'invalid',
    message: `The model returned an exploration turn that is not valid (${issue?.path.join('.') || 'response'}: ${issue?.message ?? 'invalid'})`,
  }
}

async function returnToOrigin(state: ExplorationState): Promise<void> {
  const current = state.steps.at(-1)?.url
  if (!current) return
  let left = false
  try {
    left = new URL(current).origin !== new URL(state.input.baseUrl).origin
  } catch {
    return
  }
  if (!left) return
  await withAbort(
    state.input.automation.navigate(state.input.baseUrl, state.signal),
    state.signal,
  )
  state.history.push(
    `Left the application for ${new URL(current).origin}; returned to the start page`,
  )
  state.performed.push(`Open ${startPath(state.input.baseUrl)}`)
}

async function observeAction(
  state: ExplorationState,
  instruction: string,
): Promise<WebObservedAction | undefined> {
  const actions = await withAbort(
    state.input.automation.observe(instruction, state.signal),
    state.signal,
  )
  await inferred(state)
  return actions[0]
}

async function performAction(
  state: ExplorationState,
  instruction: string,
): Promise<void> {
  const startedAt = (state.input.now?.() ?? new Date()).toISOString()
  const finished = () => (state.input.now?.() ?? new Date()).toISOString()
  const action = await observeAction(state, instruction)
  if (!action) {
    state.history.push(`Could not find: ${instruction}`)
    await record(state, {
      text: instruction,
      state: 'failed',
      message: 'No element on the page matches this action',
      startedAt,
      finishedAt: finished(),
    })
    return
  }
  const decision = state.input.guard(instruction, action)
  if (!decision.allowed) {
    state.history.push(`Blocked (${decision.reason}): ${instruction}`)
    await record(state, {
      text: instruction,
      state: 'blocked',
      message: `Not run: ${decision.reason}`,
      startedAt,
      finishedAt: finished(),
    })
    return
  }
  const result = await withAbort(
    state.input.automation.act(action, state.signal),
    state.signal,
  )
  const text = action.description || instruction
  if (result.success) {
    state.history.push(`Did: ${text}`)
    state.performed.push(text)
  } else {
    state.history.push(`Failed: ${text}`)
  }
  await record(state, {
    text,
    state: result.success ? 'passed' : 'failed',
    message: result.success ? undefined : result.message,
    startedAt,
    finishedAt: finished(),
  })
  await returnToOrigin(state)
}

async function runTurns(
  state: ExplorationState,
  maxSteps: number,
): Promise<ExplorationStopReason> {
  for (let turn = 1; turn <= maxSteps; turn += 1) {
    const startedAt = (state.input.now?.() ?? new Date()).toISOString()
    const next = await nextTurn(state, turnRequest(state, turn, maxSteps))
    if (next.kind === 'invalid') {
      state.history.push('The previous response was not valid; try again')
      await record(state, {
        text: 'Read the page',
        state: 'failed',
        message: next.message,
        startedAt,
        finishedAt: (state.input.now?.() ?? new Date()).toISOString(),
      })
      continue
    }
    addFindings(state, next.turn)
    if (next.turn.done || !next.turn.nextAction) return 'agent-done'
    await performAction(state, next.turn.nextAction)
  }
  return 'max-steps'
}

interface LinkedController {
  controller: AbortController
  timedOut: () => boolean
  dispose(): void
}

function linkedController(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): LinkedController {
  const controller = new AbortController()
  let expired = false
  const timer = setTimeout(() => {
    expired = true
    controller.abort(abortError())
  }, timeoutMs)
  const onAbort = () => controller.abort(abortError())
  if (signal?.aborted) controller.abort(abortError())
  signal?.addEventListener('abort', onAbort, { once: true })
  return {
    controller,
    timedOut: () => expired,
    dispose() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    },
  }
}

/**
 * Explores a web application with no Specification. Each turn asks the model
 * (one call) what is wrong on the current page and what to do next; the
 * next action is resolved with `observe` (one call), checked by the guard,
 * and run. Bounded by `maxSteps` turns, `timeoutMs`, and `signal`.
 */
export async function exploreWebApplication(
  input: ExploreWebApplicationInput,
): Promise<WebExplorationResult> {
  const maxSteps = input.maxSteps ?? defaultExplorationMaxSteps
  const timeoutMs = input.timeoutMs ?? defaultExplorationTimeoutMs
  const linked = linkedController(input.signal, timeoutMs)
  const state: ExplorationState = {
    input,
    steps: [],
    findings: [],
    history: [],
    performed: [],
    inferenceCount: 0,
    signal: linked.controller.signal,
  }
  let stopReason: ExplorationStopReason
  let message: string | undefined
  try {
    await mkdir(input.screenshotDirectory, { recursive: true })
    const startedAt = (input.now?.() ?? new Date()).toISOString()
    await withAbort(
      input.automation.navigate(input.baseUrl, state.signal),
      state.signal,
    )
    await record(state, {
      text: `Open ${startPath(input.baseUrl)}`,
      state: 'passed',
      startedAt,
      finishedAt: (input.now?.() ?? new Date()).toISOString(),
    })
    stopReason = await runTurns(state, maxSteps)
  } catch (cause) {
    if (state.signal.aborted) {
      stopReason = linked.timedOut() ? 'timeout' : 'cancelled'
    } else {
      stopReason = 'error'
      message = errorText(cause)
    }
  } finally {
    linked.dispose()
  }
  const result: WebExplorationResult = {
    steps: state.steps,
    findings: state.findings,
    stopReason,
    inferenceCount: state.inferenceCount,
  }
  if (message) result.message = message
  return result
}
