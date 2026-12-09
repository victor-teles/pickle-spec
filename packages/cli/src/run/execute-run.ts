import type {
  PersistedTestRun,
  RunEvent,
  ScheduledTestResult,
  TestRunStore,
} from '@pickle-spec/runner'
import {
  createSessionRegistry,
  openTestRunStore,
  scheduleScenarios,
  validateTargetSelection,
} from '@pickle-spec/runner'
import { resolveApplicationRevision } from '../configuration/application-revision'
import type { ApplicationDiagnosticBuffer } from './application-diagnostics'
import { resolveEvidencePersistence } from './evidence-persistence'
import {
  type StartedApplicationDiagnostics,
  startApplicationDiagnostics,
  stopApplication,
} from './project-run/diagnostics'
import { executePreparedRun } from './project-run/execution'
import { createRunHooks, type RunHooks } from './project-run/hooks'
import {
  type RunSecretHandles,
  resolveRunSecretHandles,
} from './project-run/secret-handles'
import {
  type PreparedRunSelection,
  prepareRunSelection,
  resolvedShard,
  selectedTargetFilter,
} from './project-run/selection'
import {
  disposeProjectRunTargets,
  type ResolvedProjectRunConfiguration,
  resolveProjectRunConfiguration,
} from './project-run/targets'
import type {
  ProjectRunOptions,
  ProjectRunResult,
  StartedProjectRun,
  StartProjectRunInput,
} from './project-run/types'

export type { InlineSpecification } from './project-run/inputs'
export {
  loadExtensions,
  loadPersistedRun,
  loadProjectSpecifications,
} from './project-run/inputs'
export { scenarioSelectionId } from './project-run/selection'
export type {
  ProjectLiveViewportUpdate,
  ProjectRunOptions,
  StartedProjectRun,
} from './project-run/types'

type ProjectRunStore = ReturnType<typeof openTestRunStore>
type PersistedProjectRun = Awaited<ReturnType<ProjectRunStore['create']>>

async function publishRunSchedule(
  input: StartProjectRunInput,
  selection: PreparedRunSelection,
  configuration: ResolvedProjectRunConfiguration,
): Promise<ScheduledTestResult[]> {
  const schedule = scheduleScenarios({
    selections: selection.selections,
    executionTargetProfiles: configuration.targets.map(
      ({ executionTargetProfile }) => executionTargetProfile,
    ),
    includeTarget: selectedTargetFilter(
      selection.selectedResults,
      selection.selections,
    ),
  })
  await input.onSchedule?.(schedule)
  return schedule
}

function createPersistedEventHandler(
  input: StartProjectRunInput,
  testRun: PersistedProjectRun,
  diagnostics: ApplicationDiagnosticBuffer,
  secretHandles: RunSecretHandles,
): (event: RunEvent) => Promise<void> {
  return async (event) => {
    // Redact after projection so application output diagnostics are covered.
    const projected = secretHandles.redactEvent(diagnostics.project(event))
    const persisted = await testRun.append(projected)
    if (projected.type === 'scenario-finished') {
      await testRun.materialize({ finished: false })
    }
    await input.onEvent?.(persisted)
  }
}

async function replayPersistedEvents(
  input: StartProjectRunInput,
  testRun: PersistedProjectRun,
): Promise<void> {
  for (const event of await testRun.events()) await input.onEvent?.(event)
}

/** Closes open Features, then stops the server, the services, and the targets. */
async function stopProjectResources(
  hooks: RunHooks | undefined,
  application: StartedApplicationDiagnostics | undefined,
  configuration: ResolvedProjectRunConfiguration | undefined,
): Promise<void> {
  await hooks?.finish()
  if (application) await stopApplication(application)
  if (configuration) await disposeProjectRunTargets(configuration.targets)
}

/**
 * Refuses execution plan validation for a Scenario that reuses a session: the
 * setup would run inside the validation run. Validating a setup works.
 */
function validatePlanValidationSelection(
  input: StartProjectRunInput,
  selection: PreparedRunSelection,
  configuration: ResolvedProjectRunConfiguration,
): void {
  if (!input.executionPlanValidation) return
  const dependent = selection.selections.find(
    ({ scenario }) => scenario.session?.role === 'dependent',
  )
  if (dependent?.scenario.session) {
    throw new Error(
      `Validating an execution plan for a Scenario that reuses session "${dependent.scenario.session.name}" is not supported yet.`,
    )
  }
  if (selection.selections.length !== 1 || configuration.targets.length !== 1) {
    throw new Error(
      'Execution plan validation requires exactly one Scenario and one target profile',
    )
  }
}

interface ProjectRunWorkInput {
  applicationRevision: string | undefined
  args: ProjectRunOptions
  input: StartProjectRunInput
  root: string
  store: TestRunStore
  testRun: PersistedTestRun
}

async function runProjectWork(context: ProjectRunWorkInput) {
  const { applicationRevision, args, input, root, store, testRun } = context
  let configuration: ResolvedProjectRunConfiguration | undefined
  let application: StartedApplicationDiagnostics | undefined
  let hooks: RunHooks | undefined
  try {
    const selection = await prepareRunSelection(store, root, input.config, args)
    configuration = await resolveProjectRunConfiguration({
      config: input.config,
      args,
      applicationRevision,
      profileIds: selection.profileIds,
      root,
      onLiveViewport: input.onLiveViewport,
    })
    validateTargetSelection(selection.selections, configuration.targets)
    validatePlanValidationSelection(input, selection, configuration)
    const secretHandles = await resolveRunSecretHandles(
      input.config,
      selection.selections,
    )
    const schedule = await publishRunSchedule(input, selection, configuration)
    application = await startApplicationDiagnostics(
      input,
      args,
      configuration.targets,
      secretHandles.secrets,
    )
    hooks = createRunHooks({
      hooks: input.config.hooks,
      root,
      runId: testRun.id,
      environment: application.services.environment,
      secrets: secretHandles.secrets,
      redactText: (text) => secretHandles.redactText(text),
      schedule,
    })
    const onEvent = createPersistedEventHandler(
      input,
      testRun,
      application.diagnostics,
      secretHandles,
    )
    await replayPersistedEvents(input, testRun)
    const runs = await executePreparedRun({
      input,
      args,
      selection,
      configuration,
      testRun,
      root,
      onEvent,
      // One registry per Test run, shared by the per-profile rerun calls.
      sessions: createSessionRegistry({
        maxAgeMinutes: (name) => input.config.sessions?.[name]?.maxAgeMinutes,
      }),
      secrets: secretHandles.secrets,
      hooks,
    })
    await hooks.finish()
    return {
      runs,
      manifest: await testRun.materialize(),
      warnings: hooks.warnings(),
    }
  } finally {
    await stopProjectResources(hooks, application, configuration)
  }
}

export async function startProjectRun(
  input: StartProjectRunInput,
): Promise<StartedProjectRun> {
  const args = input.options ?? {}
  if (args.refreshCache && args.cacheOnly) {
    throw new Error('--refresh-cache cannot be combined with --cache-only')
  }
  if (args.refreshCache && args.cacheMode === 'strict') {
    throw new Error(
      '--refresh-cache cannot be combined with --cache-mode strict',
    )
  }
  const root = input.root
  const applicationRevision = resolveApplicationRevision(
    args.applicationRevision ?? input.config.applicationRevision,
    root,
  )
  const evidencePersistence = resolveEvidencePersistence({
    argument: args.evidencePersistence,
    configured: input.config.evidence?.persistence,
    artifactsCapture: input.config.artifacts?.capture,
  })
  const store = openTestRunStore({
    root,
    evidencePersistence,
    evidencePersistenceByProfile: Object.fromEntries(
      Object.entries(input.config.executionTargetProfiles ?? {}).flatMap(
        ([profileId, profile]) =>
          profile.evidence?.persistence
            ? [[profileId, profile.evidence.persistence]]
            : [],
      ),
    ),
  })
  const testRun = await store.create({
    sourceRunId: args.rerunId,
    suite: args.suite,
    applicationRevision,
    evidencePersistence,
    shard: resolvedShard(input.config, args),
    exploration: args.exploration,
  })
  try {
    await input.onRunCreated?.(testRun.id)
  } catch (error) {
    await testRun.materialize({ state: 'infrastructure-error' })
    throw error
  }

  const runWork = () =>
    runProjectWork({ applicationRevision, args, input, root, store, testRun })
  const done = new Promise<ProjectRunResult>((finish, reject) => {
    setTimeout(() => {
      void runWork().then(finish, reject)
    }, 0)
  })

  return { id: testRun.id, done }
}
