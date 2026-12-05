import type { TestRunSummary } from '@pickle-spec/runner'
import type {
  StudioProject,
  StudioRunReadiness,
  StudioRunRequest,
  StudioRunsIndex,
  StudioScenario,
  StudioSpecification,
} from '../../server/contracts'
import type { SettingsSection } from '../studio/studio-route'

export type RunScope =
  | {
      kind: 'scenario'
      scenario: StudioScenario
      specification: StudioSpecification
    }
  | { kind: 'specification'; specification: StudioSpecification }
  | { kind: 'all' }

export type RunBlock = {
  reason: string
  settingsSection?: Extract<SettingsSection, 'credentials' | 'profiles'>
}

export type FailedOnlyRun =
  | { available: true; request: StudioRunRequest }
  | { available: false; reason: string }

export function runScope(
  specification?: StudioSpecification,
  scenario?: StudioScenario,
): RunScope {
  if (specification && scenario) {
    return { kind: 'scenario', specification, scenario }
  }
  if (specification) return { kind: 'specification', specification }
  return { kind: 'all' }
}

export function runScopeLabel(scope: RunScope): string {
  if (scope.kind === 'scenario') return 'Run Scenario'
  if (scope.kind === 'specification') return 'Run Specification'
  return 'Run all'
}

export function runScopeRequest(scope: RunScope): StudioRunRequest {
  if (scope.kind === 'scenario') {
    return {
      paths: [scope.specification.uri],
      scenarioId: scope.scenario.id,
    }
  }
  if (scope.kind === 'specification') {
    return { paths: [scope.specification.uri] }
  }
  return {}
}

function scopeReadiness(
  project: StudioProject,
  scope: RunScope,
): StudioRunReadiness | undefined {
  if (scope.kind === 'scenario' && scope.scenario.readiness) {
    return scope.scenario.readiness
  }
  if (scope.kind !== 'all' && scope.specification.canRun === false) {
    return {
      ready: false,
      reasons:
        scope.specification.runReasons ?? project.readiness?.reasons ?? [],
      checks: project.readiness?.checks,
    }
  }
  return project.readiness
}

function blockedSection(
  readiness: StudioRunReadiness,
): RunBlock['settingsSection'] {
  const blocked = readiness.checks?.find((check) => check.status === 'blocked')
  if (blocked?.id === 'model-credential') return 'credentials'
  if (blocked?.id === 'execution-target') return 'profiles'
  return undefined
}

/** Why the current scope cannot run, or undefined when it can. */
export function runBlock(
  project: StudioProject,
  scope: RunScope,
): RunBlock | undefined {
  if (scope.kind === 'all' && project.specifications.length === 0) {
    return { reason: 'Create a Specification before starting a Test run.' }
  }
  if (scope.kind === 'scenario' && scope.scenario.canRun === false) {
    return {
      reason:
        scope.scenario.readiness?.reasons[0] ??
        'This Scenario cannot run with the current configuration.',
    }
  }
  const readiness = scopeReadiness(project, scope)
  if (!readiness || readiness.ready) return undefined
  const block: RunBlock = {
    reason:
      readiness.reasons[0] ??
      'This Test run is blocked by the current configuration.',
  }
  const section = blockedSection(readiness)
  if (section) block.settingsSection = section
  return block
}

function coversScope(run: TestRunSummary, scope: RunScope): boolean {
  if (scope.kind === 'all') return true
  return run.specificationUris.includes(scope.specification.uri)
}

/** Rerun the failures of the newest finished Test run covering the scope. */
export function failedOnlyRun(
  index: StudioRunsIndex | undefined,
  scope: RunScope,
): FailedOnlyRun {
  const active = new Set(index?.activeRunIds ?? [])
  const latest = (index?.runs ?? [])
    .filter((run) => run.finishedAt && !active.has(run.id))
    .filter((run) => coversScope(run, scope))
    .toSorted((left, right) =>
      (right.finishedAt ?? '').localeCompare(left.finishedAt ?? ''),
    )[0]
  if (!latest) {
    return { available: false, reason: 'No finished Test run to rerun yet.' }
  }
  if (latest.state !== 'failed' && latest.state !== 'infrastructure-error') {
    return { available: false, reason: 'The last Test run had no failures.' }
  }
  return {
    available: true,
    request: { rerunId: latest.id, failures: true },
  }
}
