import type { TestResult } from '../execution/run-scenario'
import { requiredValue } from '../required-value'
import type { TestRunStore, TestRunSummary } from './test-run-store'

function resultScenarioKey(result: TestResult): string {
  if (result.scenario.id) return result.scenario.id
  return `${result.specification.uri}::${result.scenario.name}`
}

export function historicalDurationsFrom(results: readonly TestResult[]) {
  const durations: Record<string, number> = {}
  for (const result of results) {
    if (result.durationMs === undefined) continue
    const key = resultScenarioKey(result)
    const current = durations[key]
    if (current === undefined || result.durationMs > current) {
      durations[key] = result.durationMs
    }
  }
  return durations
}

/** The most recently finished Test run, excluding exploration runs. */
export async function latestFinishedTestRun(
  store: TestRunStore,
): Promise<TestRunSummary | undefined> {
  const runs = await store.list()
  return runs
    .filter((run) => run.finishedAt && !run.exploration)
    .toSorted((left, right) =>
      requiredValue(right.finishedAt).localeCompare(
        requiredValue(left.finishedAt),
      ),
    )[0]
}

export async function latestHistoricalDurations(
  store: TestRunStore,
): Promise<Record<string, number>> {
  const latest = await latestFinishedTestRun(store)
  if (!latest) return {}
  const persisted = await store.open(latest.id)
  const manifest = await persisted.materialize()
  return historicalDurationsFrom(manifest.results)
}
