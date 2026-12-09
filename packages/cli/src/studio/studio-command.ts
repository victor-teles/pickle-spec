import type {
  StudioExplorationGateway,
  StudioExplorationStart,
  StudioExplorationStartRequest,
  StudioLiveViewportEvent,
  StudioManagementGateway,
  StudioRunGateway,
  StudioRunRequest,
} from '@pickle-spec/studio'
import {
  createPauseGate,
  type PauseGate,
  type RunEvent,
} from '@pickle-spec/runner'
import { createCredentialStore, startStudio } from '@pickle-spec/studio'
import { studioAuthoringGateway } from '../authoring/studio-authoring'
import type { StudioCommandInput } from '../command-inputs'
import {
  defaultSpecificationGlob,
  loadConfig,
  type PickleConfig,
} from '../configuration/config'
import {
  projectSecretHandleNames,
  resolveConfigSecrets,
} from '../configuration/secrets'
import { browserProviderRegistry } from '../extensions/browser-providers'
import { diagnoseProjectEnvironment } from '../doctor/project-environment'
import {
  readExplorationFindings,
  readFindingProposalRequest,
} from '../explore/exploration-history'
import {
  ExplorationStartError,
  startExploration,
} from '../explore/exploration-start'
import { findingConfirmationRunOptions } from '../explore/finding-confirmation'
import {
  loadExtensions,
  loadPersistedRun,
  loadProjectSpecifications,
  type ProjectLiveViewportUpdate,
  startProjectRun,
} from '../run/execute-run'
import type { ProjectRunOptions } from '../run/project-run/types'
import { errorMessage } from '../terminal/command-error'
import { createStudioExecutionCacheGateway } from './studio-cache'
import { createStudioExecutionPlanGateway } from './studio-execution-plans'
import { createStudioVisualBaselineGateway } from './studio-visual-baselines'
import {
  createStudioPlanValidationService,
  type StudioPlanValidationService,
} from './execution-plan-validation/service'
import {
  clearStudioRunOwner,
  createStudioHistoryGateway,
  markStudioRunOwned,
  recoverAbandonedStudioRuns,
} from './studio-history'
import {
  discoverStudioMobileTargets,
  studioMobileEnvironmentAdapterFactory,
  validateStudioMobileTargetCapabilities,
} from './studio-mobile-targets'
import {
  loadStudioProject,
  patchStudioConfig,
  saveStudioCredential,
  studioRunReadiness,
  testStudioCredentials,
  studioRunReadinessWithEnvironment,
  studioRunSelection,
} from './studio-project'

const dayMs = 24 * 60 * 60 * 1000

interface StudioCommandContext {
  args: StudioCommandInput
  credentials: ReturnType<typeof createCredentialStore>
  extensions: Awaited<ReturnType<typeof loadExtensions>>
  project: Parameters<typeof loadStudioProject>[0]
  root: string
}

function executionPlanOverrides(
  extensions: StudioCommandContext['extensions'],
) {
  return {
    adapterIds: new Set(Object.keys(extensions.adapters ?? {})),
    hasDefaultAdapter: Boolean(extensions.adapter),
  }
}

function executionPlanGateway(
  root: string,
  args: StudioCommandInput,
  extensions: StudioCommandContext['extensions'],
  validation: StudioPlanValidationService,
) {
  const executionPlans = createStudioExecutionPlanGateway(
    root,
    args.configPath,
    process.env.PICKLE_CACHE_ROOT,
    executionPlanOverrides(extensions),
  )
  return { ...executionPlans, validation }
}

function studioManagementGateway(
  context: StudioCommandContext,
): StudioManagementGateway {
  const { args, extensions, project, root } = context
  return {
    saveConfig: (patch) => patchStudioConfig(project, patch),
    saveCredential: (input) => saveStudioCredential(project, input),
    testCredentials: () => testStudioCredentials(project),
    async discoverMobileTargets() {
      const config = await loadConfig(args.configPath, root)
      return discoverStudioMobileTargets(config, undefined, extensions.adapters)
    },
    async readiness(request) {
      const config = await loadConfig(args.configPath, root)
      const specifications = await loadProjectSpecifications(
        config.specifications ?? defaultSpecificationGlob,
        config.language,
        root,
      )
      const readiness = await studioRunReadiness(
        project,
        request,
        config,
        specifications,
      )
      const environment = await diagnoseProjectEnvironment(config, {
        profileIds: request?.profiles,
        mobileAdapterFactory: (profileId) =>
          studioMobileEnvironmentAdapterFactory(extensions.adapters, profileId),
        browserProviders: browserProviderRegistry(extensions, config),
      })
      return studioRunReadinessWithEnvironment(readiness, environment)
    },
  }
}

async function waitForStudioStop(
  server: Awaited<ReturnType<typeof startStudio>>,
  controller: AbortController,
): Promise<void> {
  await new Promise<void>((finish) => {
    const stop = () => {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
      controller.abort()
      server.stop()
      finish()
    }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
  })
}

interface StudioRunGatewayInput {
  activeRuns: Map<string, AbortController>
  context: StudioCommandContext
  controller: AbortController
  planValidation: StudioPlanValidationService
}

function studioLiveViewportEvent(
  update: ProjectLiveViewportUpdate,
): StudioLiveViewportEvent {
  if (update.kind === 'closed') {
    return { type: 'viewport-closed', target: update.target }
  }
  const { target, ...viewport } = update
  return { type: 'viewport-updated', target, viewport }
}

/** What Studio needs to start explorations; without it, Studio only reads them. */
export interface StudioExplorationStarter {
  /** Configuration with stored credentials resolved, read for each start. */
  loadConfig(): Promise<PickleConfig>
  extensionsPath?: string
  /** Shared with the run gateway, so `POST /api/runs/:id/cancel` cancels explorations. */
  activeRuns: Map<string, AbortController>
  /** Aborts every exploration when Studio stops. */
  signal?: AbortSignal
}

async function startStudioExploration(
  root: string,
  starter: StudioExplorationStarter,
  request: StudioExplorationStartRequest,
  onEvent: (event: RunEvent) => void,
): Promise<StudioExplorationStart> {
  const runController = new AbortController()
  const onStop = () => runController.abort()
  starter.signal?.addEventListener('abort', onStop, { once: true })
  let started
  try {
    started = await startExploration({
      root,
      config: await starter.loadConfig(),
      request,
      extensionsPath: starter.extensionsPath,
      signal: runController.signal,
      onEvent,
      onRunCreated: (runId) => markStudioRunOwned(root, runId),
    })
  } catch (error) {
    starter.signal?.removeEventListener('abort', onStop)
    if (error instanceof ExplorationStartError) {
      return { kind: 'refused', reason: error.reason, message: error.message }
    }
    throw error
  }
  starter.activeRuns.set(started.id, runController)
  const done = started.done
    .catch((error) => console.error(errorMessage(error)))
    .finally(async () => {
      await clearStudioRunOwner(root, started.id).catch((error) =>
        console.error(errorMessage(error)),
      )
      starter.activeRuns.delete(started.id)
      starter.signal?.removeEventListener('abort', onStop)
    })
  return { kind: 'started', id: started.id, done }
}

export function studioExplorationGateway(
  root: string,
  starter?: StudioExplorationStarter,
): StudioExplorationGateway {
  return {
    read: (runId) => readExplorationFindings(root, runId),
    proposalRequest: (runId, findingId) =>
      readFindingProposalRequest(root, runId, findingId),
    start: starter
      ? (request, onEvent) =>
          startStudioExploration(root, starter, request, onEvent)
      : undefined,
  }
}

export async function studioProjectRunOptions(
  root: string,
  args: StudioCommandInput,
  request: StudioRunRequest | undefined,
): Promise<ProjectRunOptions> {
  if (request?.confirmFinding) {
    return {
      extensionsPath: args.extensionsPath,
      ...(await findingConfirmationRunOptions(root, request.confirmFinding)),
    }
  }
  return {
    extensionsPath: args.extensionsPath,
    suite: request?.suite,
    profiles: request?.profiles ? [...request.profiles] : undefined,
    selection: studioRunSelection(request),
    rerunId: request?.rerunId,
    scenarioIds: request?.scenarioId ? [request.scenarioId] : undefined,
    failures: request?.failures,
    refreshCache: request?.refreshCache,
    cacheOnly: request?.cacheOnly,
  }
}

/** "Pause after step" for one Studio Test run; each change reaches the browser. */
function studioPauseGate(
  onEvent: Parameters<StudioRunGateway['start']>[1],
): PauseGate {
  return createPauseGate({
    onChange: (state) =>
      onEvent({
        type: 'run-pause-changed',
        pause: { paused: state.paused, waitingSteps: state.waiting.length },
      }),
  })
}

function studioRunGateway(input: StudioRunGatewayInput): StudioRunGateway {
  const { activeRuns, context, controller, planValidation } = input
  const { args, credentials, extensions, root } = context
  const pauseGates = new Map<string, PauseGate>()
  return {
    async start(request, onEvent) {
      const pauseGate = studioPauseGate(onEvent)
      const runController = new AbortController()
      const onProcessAbort = () => runController.abort()
      controller.signal.addEventListener('abort', onProcessAbort, {
        once: true,
      })
      const callbacks = {
        signal: runController.signal,
        onEvent,
        onRunCreated: (runId: string) => markStudioRunOwned(root, runId),
        onSchedule: (schedule) => onEvent({ type: 'run-scheduled', schedule }),
        onApplicationDiagnostic: (event) =>
          onEvent({ type: 'diagnostic-recorded', ...event }),
        onLiveViewport: (update) => onEvent(studioLiveViewportEvent(update)),
      } satisfies Parameters<StudioPlanValidationService['start']>[1]
      let started
      try {
        if (request?.planValidation) {
          started = await planValidation.start(
            request.planValidation,
            callbacks,
          )
        } else {
          const config = await loadConfig(args.configPath, root)
          const options = await studioProjectRunOptions(root, args, request)
          validateStudioMobileTargetCapabilities(
            config,
            await discoverStudioMobileTargets(
              config,
              undefined,
              extensions.adapters,
              options.profiles,
            ),
            options.profiles,
          )
          started = await startProjectRun({
            ...callbacks,
            stepGate: pauseGate,
            root,
            config: await resolveConfigSecrets(
              config,
              credentials,
              await projectSecretHandleNames(config, root),
            ),
            options,
          })
        }
      } catch (error) {
        controller.signal.removeEventListener('abort', onProcessAbort)
        throw error
      }
      activeRuns.set(started.id, runController)
      if (!request?.planValidation) pauseGates.set(started.id, pauseGate)
      void started.done
        .catch((error) => console.error(errorMessage(error)))
        .finally(async () => {
          await clearStudioRunOwner(root, started.id).catch((error) =>
            console.error(errorMessage(error)),
          )
          activeRuns.delete(started.id)
          pauseGates.delete(started.id)
          controller.signal.removeEventListener('abort', onProcessAbort)
        })
      return { id: started.id, done: started.done }
    },
    async snapshot(id) {
      const { events, manifest } = await loadPersistedRun(root, id)
      return { id, events, manifest }
    },
    async cancel(id) {
      activeRuns.get(id)?.abort()
    },
    async pause(id) {
      pauseGates.get(id)?.pause()
      return pauseGates.has(id)
    },
    async resume(id) {
      pauseGates.get(id)?.resume()
      return pauseGates.has(id)
    },
  }
}

export async function runStudioCommand(
  args: StudioCommandInput,
): Promise<number> {
  const root = process.cwd()
  const credentials = createCredentialStore()
  const project = {
    root,
    configPath: args.configPath,
    credentials,
  }
  const config = await loadConfig(args.configPath, root)
  const extensions = await loadExtensions(args.extensionsPath, root)
  const specificationGlobs = config.specifications ?? defaultSpecificationGlob
  async function loadProject() {
    return loadStudioProject(project)
  }
  const controller = new AbortController()
  const activeRuns = new Map<string, AbortController>()
  const context: StudioCommandContext = {
    args,
    credentials,
    extensions,
    project,
    root,
  }
  await recoverAbandonedStudioRuns(root)
  async function loadResolvedConfig() {
    return resolveConfigSecrets(
      await loadConfig(args.configPath, root),
      credentials,
    )
  }
  const planValidation = createStudioPlanValidationService({
    root,
    configPath: args.configPath,
    extensionsPath: args.extensionsPath,
    loadConfig: loadResolvedConfig,
  })
  const server = await startStudio({
    project: await loadProject(),
    loadProject,
    specificationGlobs,
    language: config.language,
    authoring: studioAuthoringGateway({
      root,
      config,
      extensions,
      loadConfig: loadResolvedConfig,
    }),
    management: studioManagementGateway(context),
    executionCache: createStudioExecutionCacheGateway(root, () =>
      loadConfig(args.configPath, root),
    ),
    executionPlans: executionPlanGateway(
      root,
      args,
      extensions,
      planValidation,
    ),
    history: createStudioHistoryGateway(root, async () => {
      const current = await loadConfig(args.configPath, root)
      return {
        maxAgeMs: current.retention?.days
          ? current.retention.days * dayMs
          : undefined,
        maxBytes: current.retention?.maxBytes,
      }
    }),
    visualBaselines: createStudioVisualBaselineGateway(root),
    explorations: studioExplorationGateway(root, {
      async loadConfig() {
        const current = await loadConfig(args.configPath, root)
        return resolveConfigSecrets(
          current,
          credentials,
          await projectSecretHandleNames(current, root),
        )
      },
      extensionsPath: args.extensionsPath,
      activeRuns,
      signal: controller.signal,
    }),
    gateway: studioRunGateway({
      activeRuns,
      context,
      controller,
      planValidation,
    }),
    hostname: args.remoteHost,
    allowRemoteAccess: Boolean(args.remoteHost),
    open: args.open,
    port: args.port,
  })
  console.log(`Studio ${server.url}`)
  await waitForStudioStop(server, controller)
  return 0
}
