import { resolve } from 'node:path'
import type {
  ScenarioHookContext,
  ScenarioHooks,
  ScheduledTestResult,
  SecretValues,
  TestResult,
} from '@pickle-spec/runner'
import { createTagPredicate } from '@pickle-spec/spec'
import type {
  HookCommand,
  HookPhase,
  ProjectHooks,
} from '../../configuration/services-config'
import { commandForShell, stopProcessGroup } from '../../server/server'
import { environmentWithSecrets } from './secret-handles'

const defaultHookTimeoutMs = 60_000
const outputTailLines = 20

export interface RunHooks {
  /** Undefined when the project configures no hooks. */
  scenarioHooks?: ScenarioHooks
  /** Counts a finished scheduled Scenario and closes its Feature after the last one. */
  scenarioFinished(result: TestResult): Promise<void>
  /** Runs `afterFeature` for every Feature still open; safe to call twice. */
  finish(): Promise<void>
  /** Redacted after-hook failures, for warnings after the run. */
  warnings(): readonly string[]
}

export interface CreateRunHooksInput {
  hooks: ProjectHooks | undefined
  root: string
  runId: string
  /** Service exports, visible to every hook. */
  environment: Readonly<Record<string, string>>
  secrets: SecretValues | undefined
  redactText(text: string): string
  schedule: readonly ScheduledTestResult[]
}

interface FeatureIdentity {
  uri: string
  name: string
  tags: readonly string[]
  profileId: string
}

interface HookRun {
  phase: HookPhase
  tags: readonly string[]
  /** Metadata such as `PICKLE_SCENARIO_NAME`, added to the hook environment. */
  metadata: Readonly<Record<string, string>>
  signal?: AbortSignal
}

interface FeatureState {
  feature: FeatureIdentity
  remaining: number
  /** Set while the Feature is open: its `beforeFeature` outcome. */
  opened?: Promise<void>
}

function hookLabel(phase: HookPhase, index: number, hook: HookCommand) {
  return `${phase} hook #${index + 1} ("${hook.command}")`
}

function outputTail(stdout: string, stderr: string): string {
  return `${stdout}\n${stderr}`
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim().length > 0)
    .slice(-outputTailLines)
    .join('\n')
}

/**
 * Runs one hook command in its own process group. Resolves with a failure
 * reason, or undefined when the command exits 0.
 */
async function runHookCommand(
  hook: HookCommand,
  cwd: string,
  env: Record<string, string>,
  signal: AbortSignal | undefined,
): Promise<string | undefined> {
  if (signal?.aborted) return 'was cancelled before it started'
  const timeoutMs = hook.timeoutMs ?? defaultHookTimeoutMs
  let child: ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'pipe'>>
  try {
    child = Bun.spawn(commandForShell(hook.command), {
      cwd,
      env: { ...process.env, ...env },
      detached: process.platform !== 'win32',
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })
  } catch (error) {
    return `could not start: ${error instanceof Error ? error.message : String(error)}`
  }
  let stopped: string | undefined
  const stop = (reason: string) => {
    stopped ??= reason
    stopProcessGroup(child)
  }
  const timeout = setTimeout(
    () => stop(`timed out after ${timeoutMs}ms`),
    timeoutMs,
  )
  const onAbort = () => stop('was cancelled')
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    if (stopped === undefined && exitCode === 0) return undefined
    const reason = stopped ?? `failed with exit code ${exitCode}`
    const output = outputTail(stdout, stderr)
    return output ? `${reason}. Output:\n${output}` : reason
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', onAbort)
  }
}

function featureKey(uri: string, profileId: string): string {
  return `${uri}\u0000${profileId}`
}

function featureMetadata(feature: FeatureIdentity) {
  return {
    PICKLE_PROFILE: feature.profileId,
    PICKLE_FEATURE_URI: feature.uri,
    PICKLE_FEATURE_NAME: feature.name,
  }
}

function contextFeature(context: ScenarioHookContext): FeatureIdentity {
  return {
    uri: context.specification.source.uri,
    name: context.specification.name,
    tags: context.specification.tags,
    profileId: context.executionTargetProfile.id,
  }
}

function scenarioMetadata(context: ScenarioHookContext) {
  return {
    ...featureMetadata(contextFeature(context)),
    PICKLE_SCENARIO_ID: context.scenario.id ?? '',
    PICKLE_SCENARIO_NAME: context.scenario.name,
    PICKLE_SCENARIO_TAGS: context.scenario.tags.join(' '),
    PICKLE_ATTEMPT: String(context.attempt),
  }
}

/**
 * Builds the setup and teardown hooks of one Test run from configuration.
 * Scenario hooks run around each attempt. A Feature is one Specification on
 * one execution target profile: it opens before its first attempt and closes
 * after its last scheduled Scenario, or when the run finishes.
 */
export function createRunHooks(input: CreateRunHooksInput): RunHooks {
  const hooks = input.hooks ?? {}
  const configured = Object.values(hooks).some((list) => list.length > 0)
  const failures: string[] = []
  if (!configured) {
    return {
      async scenarioFinished() {},
      async finish() {},
      warnings: () => failures,
    }
  }

  /** Runs the matching hooks of one phase in order. */
  async function runPhase(run: HookRun): Promise<string[]> {
    const errors: string[] = []
    const entries = hooks[run.phase] ?? []
    for (const [index, hook] of entries.entries()) {
      if (!createTagPredicate(hook.tags)(run.tags)) continue
      const reason = await runHookCommand(
        hook,
        resolve(input.root, hook.cwd ?? '.'),
        {
          ...input.environment,
          ...environmentWithSecrets(hook.env ?? {}, input.secrets),
          PICKLE_RUN_ID: input.runId,
          PICKLE_HOOK: run.phase,
          ...run.metadata,
        },
        run.signal,
      )
      if (reason === undefined) continue
      errors.push(
        input.redactText(`${hookLabel(run.phase, index, hook)} ${reason}`),
      )
      // A failed setup stops the phase; every teardown hook still runs.
      if (run.phase.startsWith('before')) break
    }
    return errors
  }

  const features = new Map<string, FeatureState>()
  for (const scheduled of input.schedule) {
    const key = featureKey(
      scheduled.specification.uri,
      scheduled.executionTargetProfile.id,
    )
    const state = features.get(key)
    if (state) state.remaining++
    else {
      features.set(key, {
        // Name and tags are filled in from the first attempt.
        feature: {
          uri: scheduled.specification.uri,
          name: scheduled.specification.name,
          tags: [],
          profileId: scheduled.executionTargetProfile.id,
        },
        remaining: 1,
      })
    }
  }

  function featureState(feature: FeatureIdentity): FeatureState {
    const key = featureKey(feature.uri, feature.profileId)
    let state = features.get(key)
    if (!state) {
      state = { feature, remaining: 0 }
      features.set(key, state)
    }
    state.feature = feature
    return state
  }

  function openFeature(
    feature: FeatureIdentity,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const state = featureState(feature)
    state.opened ??= runPhase({
      phase: 'beforeFeature',
      tags: feature.tags,
      metadata: featureMetadata(feature),
      signal,
    }).then((errors) => {
      if (errors[0]) throw new Error(errors[0])
    })
    // Every attempt awaits the outcome; this keeps a failure from being unhandled.
    state.opened.catch(() => {})
    return state.opened
  }

  async function closeFeature(state: FeatureState): Promise<void> {
    if (!state.opened) return
    state.opened = undefined
    const errors = await runPhase({
      phase: 'afterFeature',
      tags: state.feature.tags,
      metadata: featureMetadata(state.feature),
    })
    const location = `(${state.feature.uri}, profile ${state.feature.profileId})`
    failures.push(...errors.map((error) => `${error} ${location}`))
  }

  const scenarioHooks: ScenarioHooks = {
    async beforeScenario(context) {
      await openFeature(contextFeature(context), context.signal)
      const [error] = await runPhase({
        phase: 'beforeScenario',
        tags: context.scenario.tags,
        metadata: scenarioMetadata(context),
        signal: context.signal,
      })
      if (error) throw new Error(error)
    },
    async afterScenario(context) {
      // Teardown is not cancelled by Ctrl-C; each hook's timeout bounds it.
      const errors = await runPhase({
        phase: 'afterScenario',
        tags: context.scenario.tags,
        metadata: {
          ...scenarioMetadata(context),
          PICKLE_SCENARIO_STATE: context.state,
        },
      })
      if (errors.length === 0) return
      const location = `(Scenario "${context.scenario.name}", ${context.specification.source.uri}, profile ${context.executionTargetProfile.id})`
      failures.push(...errors.map((error) => `${error} ${location}`))
      throw new Error(errors.join('\n'))
    },
  }

  return {
    scenarioHooks,
    async scenarioFinished(result) {
      const state = features.get(
        featureKey(result.specification.uri, result.executionTargetProfile.id),
      )
      if (!state) return
      state.remaining--
      if (state.remaining <= 0) await closeFeature(state)
    },
    async finish() {
      for (const state of features.values()) await closeFeature(state)
    },
    warnings: () => failures,
  }
}
