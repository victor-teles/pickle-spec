import {
  ignoreTag,
  isVisualStep,
  type ScenarioSelection,
  secretHandle,
  sessionTagPrefix,
  setupTagPrefix,
} from '@pickle-spec/spec'
import { requiredValue } from '../required-value'
import type {
  ExecutionCachePolicy,
  ExecutionPolicy,
  ExecutionTargetAdapter,
  ExecutionTargetProfile,
  RunEvent,
  ScenarioExecutionCache,
  AuthoredReplayExecution,
  ScenarioRun,
  SecretValues,
  TestResult,
} from './run-scenario-types'
import {
  runSessionScheduledScenario,
  type ScheduledSessionRun,
} from './sessions/session-scheduling'
import {
  createSessionRegistry,
  type SessionRegistry,
} from './sessions/session-registry'

export interface RunTarget {
  executionTargetProfile: ExecutionTargetProfile
  adapter: ExecutionTargetAdapter
}

export interface ScenarioCompletion {
  result: TestResult
  scheduleIndex: number
}

export type ScheduledTestResult = {
  specification: TestResult['specification']
  scenario: TestResult['scenario']
  executionTargetProfile: TestResult['executionTargetProfile']
}

export interface RunScheduleInput {
  selections: readonly ScenarioSelection[]
  executionTargetProfiles: readonly ExecutionTargetProfile[]
  includeTarget?: (
    selection: ScenarioSelection,
    executionTargetProfile: ExecutionTargetProfile,
  ) => boolean
}

type ScheduledScenarioTarget = {
  selection: ScenarioSelection
  target: RunTarget
}

export interface RunScenariosInput extends ExecutionPolicy {
  selections: readonly ScenarioSelection[]
  targets?: readonly RunTarget[]
  executionTargetProfile?: ExecutionTargetProfile
  adapter?: ExecutionTargetAdapter
  executionCache?: ScenarioExecutionCache
  authoredReplay?: AuthoredReplayExecution
  projectKey?: string
  cachePolicy?: ExecutionCachePolicy
  applicationRevision?: string
  concurrency?: number
  /** Run-scoped session registry; one is created when omitted. */
  sessions?: SessionRegistry
  /** Resolved values for `<secret:NAME>` handles in the scheduled Scenarios. */
  secrets?: SecretValues
  now?: () => Date
  signal?: AbortSignal
  onEvent?: (
    event: RunEvent,
    selection: ScenarioSelection,
  ) => void | Promise<void>
  onResult?: (completion: ScenarioCompletion) => void | Promise<void>
}

function scenarioTargets(
  selections: readonly ScenarioSelection[],
  targets: readonly RunTarget[],
): ScheduledScenarioTarget[] {
  return selections.flatMap((selection) =>
    targets.map((target) => ({ selection, target })),
  )
}

function scheduledTestResult(
  selection: ScenarioSelection,
  executionTargetProfile: ExecutionTargetProfile,
): ScheduledTestResult {
  return {
    specification: {
      uri: selection.specification.source.uri,
      name: selection.specification.name,
    },
    scenario: {
      name: selection.scenario.template?.name ?? selection.scenario.name,
      id: selection.scenario.id,
      examplesId: selection.scenario.examplesId,
      examplesRowId: selection.scenario.examplesRowId,
    },
    executionTargetProfile,
  }
}

export function scheduleScenarios(
  input: RunScheduleInput,
): ScheduledTestResult[] {
  return input.selections.flatMap((selection) =>
    input.executionTargetProfiles
      .filter(
        (executionTargetProfile) =>
          input.includeTarget?.(selection, executionTargetProfile) !== false,
      )
      .map((executionTargetProfile) =>
        scheduledTestResult(selection, executionTargetProfile),
      ),
  )
}

function availableCapabilities(target: RunTarget): Set<string> {
  return new Set(
    target.executionTargetProfile.capabilities ??
      target.adapter.capabilities ??
      [],
  )
}

function targetLabel(target: RunTarget): string {
  return (
    `Execution target profile "${target.executionTargetProfile.id}" ` +
    `(adapter "${target.executionTargetProfile.adapter ?? 'custom'}")`
  )
}

function validateSessionSupport(
  target: RunTarget,
  scenario: ScenarioSelection['scenario'],
): void {
  const session = scenario.session
  if (session && !target.adapter.supportsSessionState) {
    const tag =
      session.role === 'setup'
        ? `${setupTagPrefix}${session.name}`
        : `${sessionTagPrefix}${session.name}`
    throw new Error(
      `${targetLabel(target)} does not support session reuse, required by Scenario "${scenario.name}" (${tag}). ` +
        'Session reuse is available for web profiles only.',
    )
  }
  const secretName = scenario.secretNames?.[0]
  if (secretName !== undefined && !target.adapter.supportsSecretHandles) {
    throw new Error(
      `${targetLabel(target)} does not support secret handles, required by Scenario "${scenario.name}" (${secretHandle(secretName)}). ` +
        'Secret handles are available for web profiles only.',
    )
  }
  const visualStep = scenario.steps.find(isVisualStep)
  if (visualStep && !target.adapter.supportsVisualComparison) {
    throw new Error(
      `${targetLabel(target)} does not support visual comparison, required by Scenario "${scenario.name}" (step "${visualStep.text}"). ` +
        'Visual comparison is available for web profiles only.',
    )
  }
}

function validateSetupSelections(
  selections: readonly ScenarioSelection[],
): void {
  const setups = new Set(
    selections.flatMap(({ scenario }) =>
      scenario.session?.role === 'setup' ? [scenario.session.name] : [],
    ),
  )
  for (const { scenario } of selections) {
    const session = scenario.session
    if (
      session?.role !== 'dependent' ||
      scenario.tags.includes(ignoreTag) ||
      setups.has(session.name)
    ) {
      continue
    }
    throw new Error(
      `Scenario "${scenario.name}" reuses session "${session.name}" but its setup Scenario is not selected. ` +
        `Select the Scenario tagged ${setupTagPrefix}${session.name}.`,
    )
  }
}

export function validateTargetSelection(
  selections: readonly ScenarioSelection[],
  targets: readonly RunTarget[],
): void {
  if (targets.length === 0) {
    throw new Error(
      'A test run must select at least one execution target profile',
    )
  }

  for (const target of targets) {
    const capabilities = availableCapabilities(target)
    for (const { scenario } of selections) {
      const missing = (scenario.capabilityRequirements ?? []).filter(
        (requirement) => !capabilities.has(requirement),
      )
      if (missing.length > 0) {
        throw new Error(
          `Execution target profile "${target.executionTargetProfile.id}" lacks required capabilities ` +
            `for Scenario "${scenario.name}": ${missing.join(', ')}`,
        )
      }
      validateSessionSupport(target, scenario)
    }
  }
  validateSetupSelections(selections)
}

function resolveTargets(input: RunScenariosInput): readonly RunTarget[] {
  if (input.targets) return input.targets
  if (input.executionTargetProfile && input.adapter) {
    return [
      {
        executionTargetProfile: input.executionTargetProfile,
        adapter: input.adapter,
      },
    ]
  }
  return []
}

export async function runScenarios(
  input: RunScenariosInput,
): Promise<ScenarioRun[]> {
  const concurrency = input.concurrency ?? 1
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error('concurrency must be an integer greater than or equal to 1')
  }

  const targets = resolveTargets(input)
  validateTargetSelection(input.selections, targets)

  const scheduledTargets = scenarioTargets(input.selections, targets)
  const runs: ScenarioRun[] = []
  let nextIndex = 0
  const workerCount = Math.min(concurrency, scheduledTargets.length)
  const onEvent = input.onEvent
  const sessions = input.sessions ?? createSessionRegistry({ now: input.now })
  const setupRuns = new Map<string, ScheduledSessionRun>()

  async function work(): Promise<void> {
    while (nextIndex < scheduledTargets.length) {
      const index = nextIndex++
      const { selection, target } = requiredValue(scheduledTargets[index])
      const run = await runSessionScheduledScenario({
        scheduled: {
          index,
          selection,
          target,
          input: {
            specification: selection.specification,
            scenario: selection.scenario,
            executionTargetProfile: target.executionTargetProfile,
            adapter: target.adapter,
            executionCache: input.executionCache,
            authoredReplay: input.authoredReplay,
            projectKey: input.projectKey,
            cachePolicy: input.cachePolicy,
            applicationRevision: input.applicationRevision,
            secrets: input.secrets,
            now: input.now,
            signal: input.signal,
            retry: input.retry,
            timeout: input.timeout,
          },
        },
        sessions,
        setupRuns,
        runs,
        onEvent: onEvent
          ? (event, scheduled) =>
              onEvent(
                event.type === 'scenario-finished'
                  ? { ...event, scheduleIndex: scheduled.index }
                  : event,
                scheduled.selection,
              )
          : undefined,
      })
      // A session refresh may already have replaced a setup run with more attempts.
      runs[index] ??= run
      await input.onResult?.({
        result: run.result,
        scheduleIndex: index,
      })
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => work()))
  return runs
}
