import type {
  ScenarioAttempt,
  TestResult,
  TestResultState,
  TestRunManifest,
} from '@pickle-spec/runner'
import { displayedAttemptState } from './result/live-result-projection'
import type { ResultInspectionLocation } from './result/result-inspection'
import { resultPriority } from './result/run-view'

export type RunResultRow = {
  key: string
  result: TestResult
  attempt: ScenarioAttempt
  state: TestResultState | 'running'
}

export function runResultKey(location: ResultInspectionLocation): string {
  return [
    location.specificationUri,
    location.scenarioId,
    location.examplesRowId ?? '',
    location.profileId,
    location.attempt,
  ].join(':')
}

function rowKey(result: TestResult, attempt: ScenarioAttempt): string {
  return [
    result.specification.uri,
    result.scenario.id ?? result.scenario.name,
    result.scenario.examplesRowId ?? '',
    result.executionTargetProfile.id,
    attempt.attempt,
  ].join(':')
}

/**
 * Lists every Scenario attempt in a run with failures first. Within one
 * state group the manifest order is kept, so live updates only move a row
 * when its own state changes.
 */
export function runResultRows(manifest: TestRunManifest): RunResultRow[] {
  return manifest.results
    .flatMap((result) =>
      result.attempts.map((attempt) => ({
        key: rowKey(result, attempt),
        result,
        attempt,
        state: displayedAttemptState(attempt),
      })),
    )
    .map((row, order) => ({ row, order }))
    .toSorted(
      (left, right) =>
        resultPriority(left.row.state) - resultPriority(right.row.state) ||
        left.order - right.order,
    )
    .map(({ row }) => row)
}
