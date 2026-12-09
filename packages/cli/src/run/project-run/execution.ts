import type {
  ExecutionCachePolicy,
  ExecutionCacheStore,
  PersistedTestRun,
  ScenarioCompletion,
  ScenarioRun,
  SecretValues,
  SessionRegistry,
  TestResult,
} from '@pickle-spec/runner'
import {
  createFailureLimit,
  executionCacheProjectKey,
  runScenarios,
} from '@pickle-spec/runner'
import {
  cacheStoreForMode,
  defaultCacheMode,
  openProjectCache,
} from '../../execution-cache/project-cache'
import { type PreparedRunSelection, rerunTargetPredicate } from './selection'
import type { ResolvedProjectRunConfiguration } from './targets'
import type { ProjectRunOptions, StartProjectRunInput } from './types'

type RunSelectedResultPairsInput = {
  selectedResults: readonly TestResult[]
  selections: PreparedRunSelection['selections']
  targets: ResolvedProjectRunConfiguration['targets']
} & Omit<Parameters<typeof runScenarios>[0], 'selections' | 'targets'>

interface ExecutePreparedRunInput {
  input: StartProjectRunInput
  args: ProjectRunOptions
  selection: PreparedRunSelection
  configuration: ResolvedProjectRunConfiguration
  testRun: PersistedTestRun
  root: string
  onEvent: StartProjectRunInput['onEvent']
  sessions: SessionRegistry
  secrets?: SecretValues
}

async function runSelectedResultPairs(
  input: RunSelectedResultPairsInput,
): Promise<ScenarioRun[]> {
  const runs: ScenarioRun[] = []
  const includes = rerunTargetPredicate(input.selectedResults, input.selections)
  for (const target of input.targets) {
    const profileId = target.executionTargetProfile.id
    const profileSelections = input.selections.filter((selection) =>
      includes(selection, profileId),
    )
    if (profileSelections.length === 0) continue
    const targetRuns = await runScenarios({
      ...input,
      selections: profileSelections,
      targets: [target],
    })
    runs.push(...targetRuns)
  }
  return runs
}

async function configuredExecutionCache(
  input: StartProjectRunInput,
  args: ProjectRunOptions,
  root: string,
  targets: ResolvedProjectRunConfiguration['targets'],
): Promise<ScenarioExecutionCacheInput | undefined> {
  if (!targets.some((target) => target.adapter.executionCache !== undefined)) {
    return undefined
  }
  const cache = await openProjectCache({ root, config: input.config })
  const mode = args.cacheMode ?? defaultCacheMode(cache)
  return { store: cacheStoreForMode(cache, mode), projectKey: cache.projectKey }
}

interface ScenarioExecutionCacheInput {
  store: ExecutionCacheStore
  projectKey: string
}

function cachePolicyFor(args: ProjectRunOptions): ExecutionCachePolicy {
  if (args.cacheOnly || args.cacheMode === 'strict') return 'cache-only'
  if (args.refreshCache) return 'refresh'
  return 'prefer-cache'
}

export async function executePreparedRun(
  context: ExecutePreparedRunInput,
): Promise<ScenarioRun[]> {
  const { args, configuration, input, onEvent, root, selection, testRun } =
    context
  if (input.executionPlanValidation) {
    return runScenarios({
      selections: selection.selections,
      targets: configuration.targets,
      sessions: context.sessions,
      secrets: context.secrets,
      concurrency: 1,
      retry: undefined,
      timeout: configuration.timeout,
      applicationRevision: configuration.applicationRevision,
      signal: input.signal,
      onEvent,
      authoredReplay: input.executionPlanValidation.authoredReplay,
      projectKey: executionCacheProjectKey(root, input.config.projectId),
      onResult: input.onResult
        ? (completion: ScenarioCompletion) =>
            input.onResult?.(completion.result)
        : undefined,
    })
  }
  const executionCache = await configuredExecutionCache(
    input,
    args,
    root,
    configuration.targets,
  )
  const onResult = input.onResult
  const shared = {
    executionCache: executionCache
      ? { ...executionCache, sourceRunId: testRun.id }
      : undefined,
    cachePolicy: cachePolicyFor(args),
    sessions: context.sessions,
    secrets: context.secrets,
    // One limit for the whole Test run, shared by the per-profile rerun calls.
    failureLimit:
      args.maxFailures === undefined
        ? undefined
        : createFailureLimit(args.maxFailures),
    repeatEach: args.repeatEach,
    stepGate: input.stepGate,
    signal: input.signal,
    onEvent,
    onResult: onResult
      ? (completion: ScenarioCompletion) => onResult(completion.result)
      : undefined,
  }
  if (selection.selectedResults) {
    return runSelectedResultPairs({
      selectedResults: selection.selectedResults,
      selections: selection.selections,
      targets: configuration.targets,
      retry: configuration.retry,
      timeout: configuration.timeout,
      concurrency: configuration.concurrency,
      applicationRevision: configuration.applicationRevision,
      ...shared,
    })
  }
  return runScenarios({
    selections: selection.selections,
    ...configuration,
    ...shared,
  })
}
