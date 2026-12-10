import type {
  ExecutionTargetProfile,
  TestResult,
  TestRunStore,
} from '@pickle-spec/runner'
import {
  latestHistoricalDurations,
  selectRerunResults,
} from '@pickle-spec/runner'
import {
  isSetupSelection,
  resolveScenarioId,
  type ScenarioSelection,
  type SelectionOptions,
  selectScenarios,
  withRequiredSetups,
} from '@pickle-spec/spec'
import {
  defaultSpecificationGlob,
  type PickleConfig,
} from '../../configuration/config'
import { validateProjectSessions } from '../../configuration/project-sessions'
import { requiredValue } from '../../required-value'
import { discoverSpecifications, loadPersistedRun } from './inputs'
import type { ProjectRunOptions } from './types'

type SelectedScenarios = ReturnType<typeof selectScenarios>
type ProjectSpecifications = Awaited<ReturnType<typeof discoverSpecifications>>

export type PreparedRunSelection = {
  selections: SelectedScenarios
  selectedResults?: TestResult[]
  profileIds?: string[]
}

interface PrepareRerunSelectionInput {
  root: string
  args: ProjectRunOptions
  config: PickleConfig
  specifications: ProjectSpecifications
  allSpecifications: ProjectSpecifications
  baseSelection: SelectionOptions | undefined
  shardSelection: SelectionOptions['shard']
  historicalDurations: Record<string, number> | undefined
}

export function scenarioSelectionId(selection: ScenarioSelection): string {
  return (
    selection.scenario.id ??
    resolveScenarioId(
      selection.specification.source.uri,
      selection.specification.name,
      selection.scenario.name,
      selection.scenario.tags,
    )
  )
}

export function selectionMatchesResult(
  selection: ScenarioSelection,
  result: TestResult,
): boolean {
  if (result.scenario.id) {
    return scenarioSelectionId(selection) === result.scenario.id
  }
  return selection.scenario.name === result.scenario.name
}

function requireSelections(
  selections: SelectedScenarios,
  rerun: boolean,
): void {
  if (selections.length > 0) return
  throw new Error(
    rerun
      ? 'No Scenarios match the current rerun selection'
      : 'No Scenarios match the current selection. ' +
          'Check the path, --tag, --scenario, and suite filters; draft and deprecated Features run only with --state.',
  )
}

function selectedProfileIds(
  args: ProjectRunOptions,
  config: PickleConfig,
  selectedResults: readonly TestResult[],
): string[] | undefined {
  if (args.profiles?.length) return args.profiles
  if (!config.executionTargetProfiles) return undefined
  return [
    ...new Set(
      selectedResults.map((result) => result.executionTargetProfile.id),
    ),
  ]
}

async function prepareRerunSelection(
  input: PrepareRerunSelectionInput,
): Promise<PreparedRunSelection> {
  const {
    allSpecifications,
    args,
    baseSelection,
    config,
    historicalDurations,
    root,
    shardSelection,
    specifications,
  } = input
  const rerunId = requiredValue(args.rerunId)
  const { manifest: sourceManifest } = await loadPersistedRun(root, rerunId)
  const scenarioIds = args.scenarioIds?.length ? args.scenarioIds : undefined
  const scenarioNames =
    !scenarioIds && args.selection?.scenarioName
      ? [args.selection.scenarioName]
      : undefined
  const selectedResults = selectRerunResults(sourceManifest, {
    failures: args.failures,
    scenarioIds,
    scenarioNames,
    profileIds: args.profiles?.length ? args.profiles : undefined,
  })
  if (selectedResults.length === 0) {
    throw new Error('No results match the current rerun selection')
  }
  const selections = selectScenarios(
    specifications,
    {
      ...baseSelection,
      ...args.selection,
      scenarioName: undefined,
      shard: shardSelection,
    },
    { historicalDurations },
  ).filter((selection) =>
    selectedResults.some((result) => selectionMatchesResult(selection, result)),
  )
  requireSelections(selections, true)
  return {
    selections: withRequiredSetups(selections, allSpecifications),
    selectedResults,
    profileIds: selectedProfileIds(args, config, selectedResults),
  }
}

function filterScenarioIds(
  selections: SelectedScenarios,
  scenarioIds: readonly string[] | undefined,
): SelectedScenarios {
  if (!scenarioIds?.length) return selections
  const ids = new Set(scenarioIds)
  return selections.filter((selection) =>
    ids.has(scenarioSelectionId(selection)),
  )
}

function filterSpecificationUris(
  specifications: ProjectSpecifications,
  uris: readonly string[] | undefined,
): ProjectSpecifications {
  if (!uris) return specifications
  const selected = new Set(uris)
  return specifications.filter((specification) =>
    selected.has(specification.source.uri),
  )
}

/**
 * The shard this run executes: the command's `--shard`, else the selected
 * suite's or the configuration's `selection.shard`.
 */
export function resolvedShard(
  config: PickleConfig,
  args: ProjectRunOptions,
): SelectionOptions['shard'] {
  const baseSelection = args.suite
    ? config.suites?.[args.suite]
    : config.selection
  return args.selection?.shard ?? baseSelection?.shard
}

export async function prepareRunSelection(
  store: TestRunStore,
  root: string,
  config: PickleConfig,
  args: ProjectRunOptions,
): Promise<PreparedRunSelection> {
  const specificationPatterns =
    args.pattern ?? config.specifications ?? defaultSpecificationGlob
  const allSpecifications = await discoverSpecifications(
    specificationPatterns,
    args.language ?? config.language,
    root,
    args.inlineSpecifications,
  )
  validateProjectSessions(allSpecifications, config)
  const specifications = filterSpecificationUris(
    allSpecifications,
    args.specificationUris,
  )
  const suiteSelection = args.suite ? config.suites?.[args.suite] : undefined
  if (args.suite && !suiteSelection) {
    const suites = Object.keys(config.suites ?? {})
    throw new Error(
      suites.length
        ? `Unknown test suite "${args.suite}". Available suites: ${suites.join(', ')}.`
        : `Unknown test suite "${args.suite}". Define suites in the configuration first.`,
    )
  }
  const baseSelection = suiteSelection ?? config.selection
  const shardSelection = resolvedShard(config, args)
  const historicalDurations = shardSelection
    ? await latestHistoricalDurations(store)
    : undefined
  if (args.rerunId) {
    return prepareRerunSelection({
      root,
      args,
      config,
      specifications,
      allSpecifications,
      baseSelection,
      shardSelection,
      historicalDurations,
    })
  }
  const selections = filterScenarioIds(
    selectScenarios(
      specifications,
      { ...baseSelection, ...args.selection, shard: shardSelection },
      { historicalDurations },
    ),
    args.scenarioIds,
  )
  requireSelections(selections, false)
  return {
    selections: withRequiredSetups(selections, allSpecifications),
    profileIds: args.profiles,
  }
}

function matchesSelectedResult(
  selectedResults: readonly TestResult[],
  selection: ScenarioSelection,
  profileId: string,
): boolean {
  return selectedResults.some(
    (result) =>
      result.executionTargetProfile.id === profileId &&
      selectionMatchesResult(selection, result),
  )
}

/**
 * Decides which selection runs on which profile in a rerun. A setup Scenario
 * runs on every profile where a reselected dependent reuses its session.
 */
export function rerunTargetPredicate(
  selectedResults: readonly TestResult[],
  selections: readonly ScenarioSelection[],
): (selection: ScenarioSelection, profileId: string) => boolean {
  return (selection, profileId) => {
    if (matchesSelectedResult(selectedResults, selection, profileId)) {
      return true
    }
    const session = selection.scenario.session
    if (!isSetupSelection(selection) || !session) return false
    return selections.some(
      (dependent) =>
        dependent.scenario.session?.role === 'dependent' &&
        dependent.scenario.session.name === session.name &&
        matchesSelectedResult(selectedResults, dependent, profileId),
    )
  }
}

export function selectedTargetFilter(
  selectedResults: readonly TestResult[] | undefined,
  selections: readonly ScenarioSelection[] = [],
):
  | ((
      selection: ScenarioSelection,
      executionTargetProfile: ExecutionTargetProfile,
    ) => boolean)
  | undefined {
  if (!selectedResults) return undefined
  const includes = rerunTargetPredicate(selectedResults, selections)
  return (
    selection: ScenarioSelection,
    executionTargetProfile: ExecutionTargetProfile,
  ) => includes(selection, executionTargetProfile.id)
}
