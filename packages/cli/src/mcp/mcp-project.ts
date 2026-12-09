import {
  openTestRunStore,
  type SuiteHealthQuery,
  type TestResultState,
  type TestRunSummary,
} from '@pickle-spec/runner'
import {
  authorTags,
  type SelectionOptions,
  type SpecificationState,
} from '@pickle-spec/spec'
import {
  defaultSpecificationGlob,
  loadConfig,
  type PickleConfig,
} from '../configuration/config'
import { checkProject } from '../configuration/project'
import {
  declaredSecretValues,
  loadConfigWithStoredSecrets,
} from '../configuration/secrets'
import { collectDoctorReport, doctorChecks } from '../doctor/doctor'
import { diagnoseProjectEnvironment } from '../doctor/project-environment'
import { readExplorationFindings } from '../explore/exploration-history'
import {
  type ExplorationStartRequest,
  startExploration,
} from '../explore/exploration-start'
import {
  defaultSetupCheckDependencies,
  diagnoseProjectSetup,
  projectSpecificationLoader,
} from '../doctor/setup-checks'
import {
  loadProjectSpecifications,
  scenarioSelectionId,
  startProjectRun,
} from '../run/execute-run'
import {
  clearStudioRunOwner,
  markStudioRunOwned,
} from '../studio/studio-history'
import { errorMessage } from '../terminal/command-error'
import { type ArtifactRead, readRunArtifact } from './mcp-artifacts'
import { createLiveSessions } from './mcp-live-sessions'
import { projectSecretValues } from './mcp-redaction'
import { loadProjectSuiteHealth } from './mcp-suite-health'
import {
  type FailureTraceFilter,
  publicTestResults,
  type RunEventPage,
  type RunSnapshot,
  readFailureTraces,
  readRunSnapshot,
  runEventPage,
  runOverview,
  waitForRunEvents,
} from './mcp-runs'

export interface McpProjectOptions {
  root: string
  configPath?: string
  extensionsPath?: string
  log(message: string): void
}

/** The `pickle run` selection options an MCP client may set. */
export interface McpRunRequest {
  specifications?: string
  suite?: string
  profiles?: string[]
  tag?: string
  scenario?: string
  scenarioIds?: string[]
  states?: SpecificationState[]
  rerun?: string
  failures?: boolean
  cacheOnly?: boolean
  refreshCache?: boolean
}

export interface McpEventsRequest {
  runId: string
  afterSequence: number
  limit: number
  waitMs: number
}

type ActiveRun = {
  controller: AbortController
  settled: Promise<void>
}

const silentProgress = { start() {}, update() {}, stop() {} }

function runSelection(request: McpRunRequest): SelectionOptions | undefined {
  const selection: SelectionOptions = {}
  if (request.scenario !== undefined) selection.scenarioName = request.scenario
  if (request.tag !== undefined) selection.tagExpression = request.tag
  if (request.states?.length) selection.states = request.states
  return Object.keys(selection).length > 0 ? selection : undefined
}

function newestFirst(left: TestRunSummary, right: TestRunSummary): number {
  return (
    right.startedAt.localeCompare(left.startedAt) ||
    right.id.localeCompare(left.id)
  )
}

/**
 * The project operations `pickle mcp` exposes. Runs it starts are ordinary
 * persisted test runs, owned by this process the same way Studio owns its
 * runs, so Studio lists them and recovers them if this process dies.
 */
async function storedSecretValues(config: PickleConfig): Promise<string[]> {
  if (!config.secrets) return []
  const { createCredentialStore } = await import('@pickle-spec/studio')
  return declaredSecretValues(config, createCredentialStore())
}

export function createMcpProject(options: McpProjectOptions) {
  const { root, configPath, extensionsPath } = options
  const activeRuns = new Map<string, ActiveRun>()
  const startedRunIds = new Set<string>()
  const runErrors = new Map<string, string>()
  let secretValues = projectSecretValues()

  async function refreshSecrets(config?: PickleConfig): Promise<void> {
    try {
      const resolved =
        config ?? (await loadConfigWithStoredSecrets(configPath, root))
      secretValues = projectSecretValues(
        resolved,
        process.env,
        await storedSecretValues(resolved),
      )
    } catch {
      secretValues = projectSecretValues()
    }
  }

  async function finalizeFailedRun(
    runId: string,
    cancelled: boolean,
  ): Promise<void> {
    const store = openTestRunStore({ root })
    await (
      await store.open(runId)
    ).materialize({ state: cancelled ? 'cancelled' : 'infrastructure-error' })
  }

  function trackRun(
    runId: string,
    controller: AbortController,
    done: Promise<unknown>,
  ): void {
    const settled = done
      .then(
        () => {},
        async (error) => {
          runErrors.set(runId, errorMessage(error))
          options.log(`Test run ${runId} stopped: ${errorMessage(error)}`)
          await finalizeFailedRun(runId, controller.signal.aborted)
        },
      )
      .catch((error) => options.log(errorMessage(error)))
      .finally(async () => {
        await clearStudioRunOwner(root, runId).catch((error) =>
          options.log(errorMessage(error)),
        )
        activeRuns.delete(runId)
      })
    activeRuns.set(runId, { controller, settled })
    startedRunIds.add(runId)
  }

  async function snapshot(runId: string): Promise<RunSnapshot> {
    return readRunSnapshot(root, runId)
  }

  const liveSessions = createLiveSessions({
    root,
    extensionsPath,
    async loadConfig() {
      const config = await loadConfigWithStoredSecrets(configPath, root)
      await refreshSecrets(config)
      return config
    },
    secrets: () => secretValues,
  })

  return {
    secrets: () => secretValues,
    refreshSecrets,
    liveSessions,

    async listSpecifications() {
      const config = await loadConfig(configPath, root)
      const namespaces = Object.keys(config.links ?? {})
      const specifications = await loadProjectSpecifications(
        config.specifications ?? defaultSpecificationGlob,
        config.language,
        root,
      )
      const profiles = config.executionTargetProfiles
        ? Object.entries(config.executionTargetProfiles).map(
            ([id, profile]) => ({ id, adapter: profile.adapter }),
          )
        : [
            {
              id: config.executionTargetProfile?.id ?? 'custom',
              adapter: config.executionTargetProfile?.adapter ?? 'custom',
            },
          ]
      return {
        specifications: specifications.map((specification) => ({
          uri: specification.source.uri,
          id: specification.id,
          name: specification.name,
          state: specification.state,
          tags: authorTags(specification.tags, namespaces),
          scenarios: specification.scenarios.map((scenario) => ({
            id: scenarioSelectionId({ specification, scenario }),
            name: scenario.name,
            examplesRowId: scenario.examplesRowId,
            tags: authorTags(scenario.tags, namespaces),
          })),
        })),
        suites: Object.entries(config.suites ?? {}).map(([name, query]) => ({
          name,
          ...query,
        })),
        profiles,
      }
    },

    async checkReadiness() {
      const report = await collectDoctorReport(
        { configPath, extensionsPath },
        {
          cwd: root,
          check: checkProject,
          load: loadConfig,
          diagnose: diagnoseProjectEnvironment,
          setup: (config) =>
            diagnoseProjectSetup(config, {
              ...defaultSetupCheckDependencies,
              specifications: projectSpecificationLoader(root),
            }),
          progress: silentProgress,
        },
      )
      return {
        ready: report.ready && !report.projectFilesError,
        checks: doctorChecks(report),
      }
    },

    async startRun(request: McpRunRequest) {
      const config = await loadConfigWithStoredSecrets(configPath, root)
      await refreshSecrets(config)
      const controller = new AbortController()
      const started = await startProjectRun({
        root,
        config,
        signal: controller.signal,
        onRunCreated: (runId) => markStudioRunOwned(root, runId),
        options: {
          pattern: request.specifications,
          extensionsPath,
          suite: request.suite,
          profiles: request.profiles,
          selection: runSelection(request),
          scenarioIds: request.scenarioIds,
          rerunId: request.rerun,
          failures: request.failures,
          cacheOnly: request.cacheOnly,
          refreshCache: request.refreshCache,
        },
      })
      trackRun(started.id, controller, started.done)
      return { runId: started.id, status: 'running' }
    },

    /**
     * Starts `pickle explore` (local base URLs only, one at a time) and
     * returns its run id. Tracked like start_run, so cancel_run and get_run
     * work for it.
     */
    async startExploration(request: ExplorationStartRequest) {
      const config = await loadConfigWithStoredSecrets(configPath, root)
      await refreshSecrets(config)
      const controller = new AbortController()
      const started = await startExploration({
        root,
        config,
        request,
        extensionsPath,
        signal: controller.signal,
        onRunCreated: (runId) => markStudioRunOwned(root, runId),
      })
      trackRun(started.id, controller, started.done)
      return { runId: started.id, status: 'running' }
    },

    async cancelRun(runId: string) {
      const active = activeRuns.get(runId)
      if (!active) {
        const current = await snapshot(runId)
        return {
          runId,
          cancelled: false,
          reason: current.finished
            ? 'The test run is already finished.'
            : 'Only test runs started by this pickle mcp process can be cancelled here.',
        }
      }
      active.controller.abort()
      await active.settled
      return { runId, cancelled: true }
    },

    async getRun(runId: string) {
      const overview = runOverview(await snapshot(runId))
      return {
        ...overview,
        startedByThisServer: startedRunIds.has(runId),
        error: runErrors.get(runId),
      }
    },

    async getRunEvents(
      request: McpEventsRequest,
      signal: AbortSignal,
    ): Promise<RunEventPage> {
      const current = await waitForRunEvents(
        () => snapshot(request.runId),
        request.afterSequence,
        request.waitMs,
        signal,
      )
      return runEventPage(current, request.afterSequence, request.limit)
    },

    async getTestResults(runId: string, states: TestResultState[] | undefined) {
      const current = await snapshot(runId)
      return {
        runId,
        status: current.finished ? 'finished' : 'running',
        state: current.manifest?.state,
        results: publicTestResults(current, states),
      }
    },

    async listRuns(limit: number) {
      const runs = (await openTestRunStore({ root }).list()).toSorted(
        newestFirst,
      )
      return {
        total: runs.length,
        runs: runs.slice(0, limit).map((run) => ({
          ...run,
          status: run.finishedAt ? 'finished' : 'running',
        })),
      }
    },

    suiteHealth: (query: SuiteHealthQuery) =>
      loadProjectSuiteHealth(root, query),

    async getExplorationFindings(runId: string) {
      const findings = await readExplorationFindings(root, runId)
      if (!findings) {
        throw new Error(
          `Test run "${runId}" is not an exploration. Use list_runs and pick a run whose exploration role is "explore".`,
        )
      }
      return findings
    },

    async getFailureTraces(runId: string, filter: FailureTraceFilter) {
      return readFailureTraces(root, await snapshot(runId), filter)
    },

    async readArtifact(
      runId: string,
      path: string,
      maxTextBytes: number,
    ): Promise<ArtifactRead> {
      return readRunArtifact(root, await snapshot(runId), path, maxTextBytes)
    },

    /**
     * Closes live sessions, then cancels runs this process started and waits
     * for their evidence.
     */
    async close(): Promise<void> {
      await liveSessions.closeAll()
      const pending = [...activeRuns.values()]
      for (const run of pending) run.controller.abort()
      await Promise.all(pending.map((run) => run.settled))
    },
  }
}

export type McpProject = ReturnType<typeof createMcpProject>
