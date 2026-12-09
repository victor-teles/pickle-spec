import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  createSessionRegistry,
  type EvidenceAvailability,
  evidenceKinds,
  type ExecutionTargetProfile,
  type ExplorationRecord,
  openTestRunStore,
  type PersistedTestRun,
  type RunEvent,
  type RunEventPayload,
  type RunEventScope,
  type ScenarioAttempt,
  type SessionRegistry,
  type SessionStateValue,
  type TestArtifact,
  type TestResultState,
  type TestRunManifest,
  type TestStepResult,
} from '@pickle-spec/runner'
import { setupSelectionsFor } from '@pickle-spec/spec'
import {
  createExplorationGuard,
  explorationFocusPathLimit,
  exploreWebApplication,
  openWebExplorationSession,
  type WebExplorationResult,
  type WebExplorationStep,
} from '@pickle-spec/web'
import { resolveApplicationRevision } from '../configuration/application-revision'
import {
  defaultSpecificationGlob,
  type PickleConfig,
} from '../configuration/config'
import { validateProjectSessions } from '../configuration/project-sessions'
import { browserProviderRegistry } from '../extensions/browser-providers'
import { projectSecretValues } from '../mcp/mcp-redaction'
import {
  type StartedApplicationDiagnostics,
  startApplicationDiagnostics,
  stopApplication,
} from '../run/project-run/diagnostics'
import { executePreparedRun } from '../run/project-run/execution'
import {
  loadExtensions,
  loadProjectSpecifications,
} from '../run/project-run/inputs'
import { resolveRunSecretHandles } from '../run/project-run/secret-handles'
import {
  disposeProjectRunTargets,
  type ResolvedProjectRunConfiguration,
  resolveProjectRunConfiguration,
} from '../run/project-run/targets'
import type { StartProjectRunInput } from '../run/project-run/types'
import { type ChangedPaths, resolveChangedPaths } from '../changed-paths'
import {
  createExplorationRedactor,
  type ExplorationRedactor,
  sessionStateValues,
} from './exploration-redaction'
import {
  type ExplorationTarget,
  resolveExplorationTarget,
} from './exploration-target'

export const explorationSpecification = {
  name: 'Exploration',
  uri: 'pickle:explore',
} as const

export interface ExplorationRunInput {
  root: string
  /** Configuration with stored credentials already resolved. */
  config: PickleConfig
  goal?: string
  profileId?: string
  session?: string
  maxSteps: number
  timeoutMs: number
  allowRemote: boolean
  /**
   * Git ref for the `--changed-since` focus hint. The changed paths (names
   * only, capped at 50) reach the explorer as a hint, never as a limit.
   */
  changedSince?: string
  headed?: boolean
  extensionsPath?: string
  signal?: AbortSignal
  onEvent?: (event: RunEvent) => void | Promise<void>
  onRunCreated?: (runId: string) => void | Promise<void>
}

export interface ExplorationRunOutcome {
  runId: string
  manifest: TestRunManifest
  record?: ExplorationRecord
  inferenceCount: number
  /** Why the exploration did not run, such as a failed session setup. */
  problem?: string
}

interface ExplorationContext {
  input: ExplorationRunInput
  target: ExplorationTarget
  testRun: PersistedTestRun
  redactor: ExplorationRedactor
  configuration: ResolvedProjectRunConfiguration
  changed?: ChangedPaths
  append: (payload: RunEventPayload) => Promise<void>
}

type SessionRestore =
  | { kind: 'none' }
  | { kind: 'restored'; state: SessionStateValue; setupCount: number }
  | { kind: 'unavailable'; message: string; setupCount: number }

function scenarioIdFor(goal: string | undefined): string {
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(goal?.trim() ?? '')
  return `explore-${hasher.digest('hex').slice(0, 12)}`
}

function scenarioFor(goal: string | undefined) {
  return {
    id: scenarioIdFor(goal),
    name: goal?.trim() ? `Explore: ${goal.trim()}` : 'Explore the application',
  }
}

function persistedEventHandler(
  input: ExplorationRunInput,
  testRun: PersistedTestRun,
  redact: (event: RunEvent) => RunEvent,
): (event: RunEvent) => Promise<void> {
  return async (event) => {
    const persisted = await testRun.append(redact(event))
    if (persisted.type === 'scenario-finished') {
      await testRun.materialize({ finished: false })
    }
    await input.onEvent?.(persisted)
  }
}

function startInputFor(input: ExplorationRunInput): StartProjectRunInput {
  return { root: input.root, config: input.config, signal: input.signal }
}

async function restoreSession(
  context: ExplorationContext,
  name: string,
  registry: SessionRegistry,
): Promise<SessionRestore> {
  const { input, target } = context
  const specifications = await loadProjectSpecifications(
    input.config.specifications ?? defaultSpecificationGlob,
    input.config.language,
    input.root,
  )
  validateProjectSessions(specifications, input.config)
  const setups = setupSelectionsFor(new Set([name]), specifications)
  if (setups.length === 0) {
    throw new Error(
      `No Scenario is tagged @pickle:setup:${name}, so session "${name}" cannot be reused. Run pickle check for details.`,
    )
  }
  const secretHandles = await resolveRunSecretHandles(input.config, setups)
  for (const secretName of secretHandles.secrets?.names ?? []) {
    const value = secretHandles.secrets?.value(secretName)
    if (value) context.redactor.addSecret(secretName, value)
  }
  await executePreparedRun({
    input: startInputFor(input),
    args: {},
    selection: { selections: setups, profileIds: [target.profileId] },
    configuration: context.configuration,
    testRun: context.testRun,
    root: input.root,
    onEvent: persistedEventHandler(input, context.testRun, (event) =>
      context.redactor.event(secretHandles.redactEvent(event)),
    ),
    sessions: registry,
    secrets: secretHandles.secrets,
  })
  const acquisition = await registry.acquire(
    { name, profileId: target.profileId },
    async () => 'skipped',
    input.signal,
  )
  if (acquisition.kind === 'restore') {
    const state = await acquisition.open()
    context.redactor.add(sessionStateValues(state))
    return { kind: 'restored', state, setupCount: setups.length }
  }
  const state =
    acquisition.kind === 'unavailable' ? acquisition.setupState : 'cancelled'
  return {
    kind: 'unavailable',
    message: `The setup Scenario for session "${name}" did not pass (${state}), so nothing was explored.`,
    setupCount: setups.length,
  }
}

function stepResult(step: WebExplorationStep): TestStepResult {
  const durationMs = Math.max(
    0,
    Date.parse(step.finishedAt) - Date.parse(step.startedAt),
  )
  const result: TestStepResult = {
    index: step.index,
    startedAt: step.startedAt,
    finishedAt: step.finishedAt,
    durationMs,
    step: {
      keyword: step.index === 0 ? 'Given ' : 'When ',
      text: step.text,
      type: step.index === 0 ? 'context' : 'action',
    },
    // Exploration does not fail on a step: a blocked or failed action is
    // reported to the model and recorded as skipped with its reason.
    state: step.state === 'passed' ? 'passed' : 'skipped',
    resolvedActions: [{ description: step.text }],
  }
  if (step.message) result.message = step.message
  return result
}

async function screenshotArtifact(
  path: string | undefined,
): Promise<TestArtifact[] | undefined> {
  if (!path) return undefined
  const file = Bun.file(path)
  if (!(await file.exists())) return undefined
  return [
    {
      kind: 'screenshot',
      path,
      mediaType: 'image/png',
      name: basename(path),
      capturedAt: new Date().toISOString(),
      sizeBytes: file.size,
    },
  ]
}

function evidenceAvailability(
  steps: readonly TestStepResult[],
): EvidenceAvailability[] {
  const screenshots = steps.some((step) => step.artifacts?.length)
  return evidenceKinds.map((kind) => {
    if (kind !== 'screenshot') return { kind, state: 'not-supported' }
    return screenshots
      ? { kind, state: 'available' }
      : { kind, state: 'capture-failed' }
  })
}

function attemptState(result: WebExplorationResult): TestResultState {
  if (result.stopReason === 'error') return 'infrastructure-error'
  if (result.stopReason === 'cancelled') return 'cancelled'
  return 'passed'
}

const stopMessages = {
  'agent-done': 'The explorer finished the goal.',
  'max-steps': 'The explorer reached the step limit.',
  timeout: 'The explorer reached the time limit.',
  cancelled: 'The exploration was cancelled.',
  error: 'The exploration stopped with an error.',
} as const

interface ExplorationScope {
  scenario: ReturnType<typeof scenarioFor>
  profile: ExecutionTargetProfile
  scope: RunEventScope
  scheduleIndex: number
}

async function explore(
  context: ExplorationContext,
  scope: ExplorationScope,
  restore: SessionStateValue | undefined,
): Promise<{ attempt: ScenarioAttempt; result: WebExplorationResult }> {
  const { input, target } = context
  const startedAt = new Date().toISOString()
  await context.append({
    type: 'scenario-started',
    scenario: scope.scenario,
    executionTargetProfile: scope.profile,
    scope: scope.scope,
  })
  const steps: TestStepResult[] = []
  const screenshots = await mkdtemp(join(tmpdir(), 'pickle-explore-'))
  let result: WebExplorationResult
  try {
    const extensions = await loadExtensions(input.extensionsPath, input.root)
    const session = await openWebExplorationSession({
      options: target.web,
      factory: extensions.webAutomationFactory,
      browserProviders: browserProviderRegistry(extensions, input.config),
      restore,
      signal: input.signal,
    })
    try {
      result = await exploreWebApplication({
        automation: session.automation,
        baseUrl: target.baseUrl,
        modelBaseUrl: target.modelBaseUrl,
        goal: input.goal,
        focusPaths: context.changed?.paths,
        maxSteps: input.maxSteps,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
        guard: createExplorationGuard({ remote: target.remote }),
        screenshotDirectory: screenshots,
        async onStep(step) {
          const recorded: TestStepResult = {
            ...stepResult(step),
            artifacts: await screenshotArtifact(step.screenshotPath),
          }
          steps.push(recorded)
          const stepScope = { ...scope.scope, stepIndex: step.index }
          await context.append({
            type: 'step-started',
            step: recorded.step,
            scenario: scope.scenario,
            executionTargetProfile: scope.profile,
            scope: stepScope,
          })
          await context.append({
            type: 'step-finished',
            result: recorded,
            scenario: scope.scenario,
            executionTargetProfile: scope.profile,
            scope: stepScope,
          })
        },
        async onInference(inferenceCount) {
          await context.append({
            type: 'inference-count-updated',
            inferenceCount,
            scope: scope.scope,
          })
        },
      })
    } finally {
      await session.close()
    }
  } catch (cause) {
    result = {
      steps: [],
      findings: [],
      stopReason: input.signal?.aborted ? 'cancelled' : 'error',
      inferenceCount: 0,
      message: cause instanceof Error ? cause.message : String(cause),
    }
  }
  const finishedAt = new Date().toISOString()
  const record = context.redactor.record({
    version: 1,
    goal: input.goal?.trim() || undefined,
    baseUrl: target.modelBaseUrl,
    stopReason: result.stopReason,
    maxSteps: input.maxSteps,
    timeoutMs: input.timeoutMs,
    session: input.session,
    // The ref and how many paths changed; the paths themselves are not kept.
    changedSince: context.changed
      ? { ref: context.changed.ref, pathCount: context.changed.total }
      : undefined,
    findings: result.findings,
  })
  const attempt: ScenarioAttempt = {
    attempt: 1,
    startedAt,
    finishedAt,
    durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)),
    state: attemptState(result),
    steps,
    executionMode: 'adaptive',
    inferenceCount: result.inferenceCount,
    message: context.redactor.text(
      result.message
        ? `${stopMessages[result.stopReason]} ${result.message}`
        : stopMessages[result.stopReason],
    ),
    evidenceAvailability: evidenceAvailability(steps),
    exploration: record,
  }
  try {
    await context.append({
      type: 'scenario-finished',
      specification: explorationSpecification,
      scenario: scope.scenario,
      executionTargetProfile: scope.profile,
      scope: scope.scope,
      attempt,
      scheduleIndex: scope.scheduleIndex,
    })
  } finally {
    await rm(screenshots, { recursive: true, force: true })
  }
  return { attempt, result }
}

async function runExploration(
  context: ExplorationContext,
): Promise<Omit<ExplorationRunOutcome, 'runId' | 'manifest'>> {
  const { input, target } = context
  const registry = createSessionRegistry({
    maxAgeMinutes: (name) => input.config.sessions?.[name]?.maxAgeMinutes,
  })
  const restored: SessionRestore = input.session
    ? await restoreSession(context, input.session, registry)
    : { kind: 'none' }
  if (restored.kind === 'unavailable') {
    return { inferenceCount: 0, problem: restored.message }
  }
  const profile = context.configuration.targets.find(
    (candidate) => candidate.executionTargetProfile.id === target.profileId,
  )?.executionTargetProfile ?? { id: target.profileId, adapter: 'web' }
  const scenario = scenarioFor(input.goal)
  const { attempt, result } = await explore(
    context,
    {
      scenario,
      profile,
      scope: {
        scenarioId: scenario.id,
        executionTargetProfileId: target.profileId,
        attempt: 1,
      },
      scheduleIndex: restored.kind === 'restored' ? restored.setupCount : 0,
    },
    restored.kind === 'restored' ? restored.state : undefined,
  )
  return {
    record: attempt.exploration,
    inferenceCount: result.inferenceCount,
    problem: result.stopReason === 'error' ? attempt.message : undefined,
  }
}

/** Finishes the run when the targets cannot be resolved, so history never shows it running forever. */
async function resolveConfigurationOrFinish(
  testRun: PersistedTestRun,
  args: Parameters<typeof resolveProjectRunConfiguration>[0],
): Promise<ResolvedProjectRunConfiguration> {
  try {
    return await resolveProjectRunConfiguration(args)
  } catch (error) {
    await testRun.materialize({ state: 'infrastructure-error' }).catch(() => {})
    throw error
  }
}

function sensitiveCredentials(config: PickleConfig): string[] {
  return projectSecretValues(config)
}

/**
 * Runs `pickle explore` as a persisted Test run marked
 * `exploration: { role: 'explore' }`. It writes only to Pickle's run storage,
 * never to the project.
 */
export async function runExplorationRun(
  input: ExplorationRunInput,
): Promise<ExplorationRunOutcome> {
  const target = resolveExplorationTarget(input.config, {
    profileId: input.profileId,
    allowRemote: input.allowRemote,
    headed: input.headed,
  })
  // Resolved before the run exists, so a bad ref creates no run (exit 2).
  const changed =
    input.changedSince === undefined
      ? undefined
      : await resolveChangedPaths(
          input.root,
          input.changedSince,
          explorationFocusPathLimit,
        )
  const applicationRevision = resolveApplicationRevision(
    input.config.applicationRevision,
    input.root,
  )
  const store = openTestRunStore({
    root: input.root,
    evidencePersistence: 'always',
  })
  const testRun = await store.create({
    applicationRevision,
    evidencePersistence: 'always',
    exploration: { role: 'explore' },
  })
  await input.onRunCreated?.(testRun.id)
  const redactor = createExplorationRedactor({
    credentials: sensitiveCredentials(input.config),
  })
  for (const event of await testRun.events()) await input.onEvent?.(event)
  const configuration = await resolveConfigurationOrFinish(testRun, {
    config: input.config,
    args: { extensionsPath: input.extensionsPath, headed: input.headed },
    applicationRevision,
    profileIds: [target.profileId],
    root: input.root,
  })
  const context: ExplorationContext = {
    input,
    target,
    testRun,
    redactor,
    configuration,
    changed,
    append: async (payload) => {
      const persisted = await testRun.append(redactor.payload(payload))
      if (persisted.type === 'scenario-finished') {
        await testRun.materialize({ finished: false })
      }
      await input.onEvent?.(persisted)
    },
  }
  let application: StartedApplicationDiagnostics | undefined
  try {
    // Services may read secrets through their env; explorations run no hooks.
    const serviceSecrets = await resolveRunSecretHandles(input.config, [])
    for (const name of serviceSecrets.secrets?.names ?? []) {
      const value = serviceSecrets.secrets?.value(name)
      if (value) redactor.addSecret(name, value)
    }
    application = await startApplicationDiagnostics(
      startInputFor(input),
      {},
      configuration.targets,
      serviceSecrets.secrets,
    )
    const outcome = await runExploration(context)
    const manifest = await testRun.materialize(
      outcome.problem && !outcome.record
        ? { state: 'infrastructure-error' }
        : undefined,
    )
    return { runId: testRun.id, manifest, ...outcome }
  } catch (error) {
    await testRun
      .materialize({
        state: input.signal?.aborted ? 'cancelled' : 'infrastructure-error',
      })
      .catch(() => {})
    throw error
  } finally {
    if (application) await stopApplication(application)
    await disposeProjectRunTargets(configuration.targets)
  }
}
