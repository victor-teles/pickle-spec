import type { OpenSessionInput, StepTargetSession } from '@pickle-spec/runner'
import { resolveScenarioId } from '@pickle-spec/spec'
import {
  createWebStepFinalizer,
  webEvidenceDirectory,
} from '../../evidence/web-step-finalizer'
import { defaultWebActionTimeoutMs } from '../../execution-cache/web-execution-cache'
import type { WebVisualStepRunner } from '../../execution-cache/web-cache-instructions'
import {
  runVisualComparison,
  type WebVisualBehavior,
} from '../../visual/visual-comparison'
import { createWebCacheSession } from '../../execution-cache/web-cache-session'
import { requiredValue } from '../../required-value'
import { abortError, isAbortError, withAbort } from '../automation/abort'
import type { WebAutomation } from '../automation/web-automation'
import type { ResolvedFidelity } from '../configuration/fidelity'
import type { WebAdapterOptions } from '../configuration/web-options'
import type { BrowserProviderRegistry } from '../providers/browser-provider'
import type {
  WebLiveViewport,
  WebLiveViewportTarget,
  WebLiveViewportUpdate,
} from '../live-viewport'
import { browserOptionsForSession } from './web-browser-options'
import { parseWebSessionState } from './web-session-state'
import { createWebLiveSession } from './web-live-session'
import { budgetedAutomation, webModelBudget } from './web-model-budget'
import type { WebProcessPool } from './web-pool'

export interface WebAdapterBehavior {
  navigationPolicy?: 'delayed' | 'eager'
  onLiveViewport?: (update: WebLiveViewportUpdate) => void
  /** Visual comparison mode and project root for baselines. */
  visual?: WebVisualBehavior
  /** Custom browser providers for the built-in Stagehand factory. */
  browserProviders?: BrowserProviderRegistry
}

type LogicalWebSession = Awaited<
  ReturnType<WebProcessPool['openLogicalSession']>
>

export interface OpenWebSessionContext {
  options: WebAdapterOptions
  behavior: WebAdapterBehavior
  requireProviderApiKey: boolean
  fidelity: ResolvedFidelity
  pool: WebProcessPool
}

interface CloseWebSessionInput {
  automation: WebAutomation
  interrupted: () => boolean
  logicalSession: LogicalWebSession
  signal?: AbortSignal
}

function liveViewportTarget(input: OpenSessionInput): WebLiveViewportTarget {
  return {
    scenarioId:
      input.scenario.id ??
      resolveScenarioId(
        input.specification.source.uri,
        input.specification.name,
        input.scenario.template?.name ?? input.scenario.name,
        input.scenario.tags,
      ),
    examplesRowId: input.scenario.examplesRowId,
    profileId: input.executionTargetProfile.id,
  }
}

function liveViewportSink(
  behavior: WebAdapterBehavior,
  input: OpenSessionInput,
): ((viewport: WebLiveViewport) => void) | undefined {
  if (!behavior.onLiveViewport) return undefined
  const target = liveViewportTarget(input)
  return (viewport) => behavior.onLiveViewport?.({ ...viewport, target })
}

async function closeWebSession(input: CloseWebSessionInput): Promise<void> {
  const automationClose = input.automation.close()
  if (input.interrupted()) {
    await input.logicalSession.discard()
    await automationClose
    return
  }
  try {
    await withAbort(automationClose, input.signal)
  } catch (error) {
    await input.logicalSession.discard()
    if (isAbortError(error, input.signal)) {
      await automationClose
      return
    }
    throw error
  }
  if (input.interrupted()) await input.logicalSession.discard()
  else await input.logicalSession.release()
}

function sessionCloser(
  input: OpenSessionInput,
  automation: WebAutomation,
  logicalSession: LogicalWebSession,
) {
  let closePromise: Promise<void> | undefined
  let interrupted = Boolean(input.signal?.aborted)
  const markInterrupted = () => {
    interrupted = true
  }
  const close = async () => {
    if (closePromise) return closePromise
    input.signal?.removeEventListener('abort', onAbort)
    closePromise = closeWebSession({
      automation,
      interrupted: () => interrupted || Boolean(input.signal?.aborted),
      logicalSession,
      signal: input.signal,
    })
    return closePromise
  }
  const onAbort = () => {
    markInterrupted()
    void close()
  }
  input.signal?.addEventListener('abort', onAbort, { once: true })
  return { close, markInterrupted }
}

function shouldNavigateEagerly(
  behavior: WebAdapterBehavior,
  cacheReplay: boolean,
  automation: WebAutomation,
): boolean {
  return (
    behavior.navigationPolicy === 'eager' &&
    !cacheReplay &&
    !automation.executeInstruction
  )
}

interface CreateRuntimeInput {
  automation: WebAutomation
  cacheReplay: boolean
  context: OpenWebSessionContext
  executionMode: OpenSessionInput['mode']
  finish: ReturnType<typeof createWebStepFinalizer>
  input: OpenSessionInput
}

function visualStepRunner(
  context: OpenWebSessionContext,
  input: OpenSessionInput,
  automation: WebAutomation,
): WebVisualStepRunner {
  const capture = automation.captureVisual?.bind(automation)
  return (instruction, stepIndex, signal) =>
    runVisualComparison({
      instruction,
      stepNumber: stepIndex + 1,
      specificationUri: input.specification.source.uri,
      profileId: input.executionTargetProfile.id,
      mode: context.behavior.visual?.snapshots ?? 'compare',
      projectRoot: context.behavior.visual?.projectRoot ?? process.cwd(),
      evidenceDirectory: webEvidenceDirectory(input, context.options),
      timeoutMs:
        context.options.browser?.actTimeoutMs ?? defaultWebActionTimeoutMs,
      capture,
      signal,
    })
}

function hasSecretHandles(input: OpenSessionInput): boolean {
  return (input.scenario.secretNames?.length ?? 0) > 0
}

async function createRuntime({
  automation,
  cacheReplay,
  context,
  executionMode,
  finish,
  input,
}: CreateRuntimeInput): Promise<Omit<StepTargetSession, 'close'>> {
  if (
    cacheReplay ||
    hasSecretHandles(input) ||
    (executionMode === 'adaptive' && automation.executeInstruction)
  ) {
    return createWebCacheSession({
      input,
      options: context.options,
      automation,
      finish,
      visual: visualStepRunner(context, input, automation),
    })
  }
  const initiallyNavigated = shouldNavigateEagerly(
    context.behavior,
    cacheReplay,
    automation,
  )
  if (initiallyNavigated) {
    await automation.navigate(context.options.baseUrl, input.signal)
  }
  return createWebLiveSession({
    input,
    options: context.options,
    automation,
    finish,
    initiallyNavigated,
  })
}

export async function openWebSession(
  context: OpenWebSessionContext,
  input: OpenSessionInput,
): Promise<StepTargetSession> {
  const executionMode = input.mode ?? 'adaptive'
  const cacheReplay =
    executionMode === 'replay' && input.executionCache !== undefined
  const browserOptions = browserOptionsForSession(
    input,
    context.options,
    context.requireProviderApiKey,
  )
  const budget = webModelBudget(context.options, input)
  const logicalSession = await context.pool.openLogicalSession(
    browserOptions,
    input.signal,
    context.fidelity,
    executionMode,
    liveViewportSink(context.behavior, input),
  )
  const automation = budgetedAutomation(logicalSession.automation, budget)
  const { close, markInterrupted } = sessionCloser(
    input,
    automation,
    logicalSession,
  )
  if (input.signal?.aborted) {
    await close()
    throw abortError()
  }
  try {
    await prepareSessionState(input, automation, logicalSession)
  } catch (error) {
    await close()
    throw error
  }
  let stepIndex = 0
  const finish = createWebStepFinalizer({
    input,
    options: context.options,
    automation,
    stepNumber: () => stepIndex,
  })
  await finish.start()
  const runtime = await createRuntime({
    automation,
    cacheReplay,
    context,
    executionMode,
    finish,
    input,
  })
  const session: StepTargetSession = {
    async executeStep(step, signal, stepContext) {
      stepIndex++
      try {
        return await runtime.executeStep(step, signal, stepContext)
      } catch (error) {
        if (isAbortError(error, signal)) markInterrupted()
        throw error
      }
    },
    close,
  }
  if (runtime.complete) {
    session.complete = () => requiredValue(runtime.complete).call(runtime)
  }
  if (input.sessionState?.capture) {
    session.captureSessionState = async () => {
      if (!automation.exportSessionState) {
        throw new Error(
          'The web automation factory does not implement exportSessionState',
        )
      }
      return automation.exportSessionState()
    }
  }
  return session
}

/**
 * Refuses secret handles without deterministic execution and applies restored
 * session state after the pool verified a clean context, before any step.
 */
async function prepareSessionState(
  input: OpenSessionInput,
  automation: WebAutomation,
  logicalSession: LogicalWebSession,
): Promise<void> {
  if (hasSecretHandles(input) && !automation.executeInstruction) {
    throw new Error(
      'Secret handles require deterministic browser execution; the web automation factory does not implement executeInstruction. ' +
        'Pickle Spec never sends secret values to the agent.',
    )
  }
  const restore = input.sessionState?.restore
  if (restore === undefined) return
  if (!automation.importSessionState) {
    throw new Error(
      'The web automation factory does not implement importSessionState',
    )
  }
  logicalSession.markSeeded()
  await automation.importSessionState(parseWebSessionState(restore))
}
