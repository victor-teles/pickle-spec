import type { TestRunSummary } from '@pickle-spec/runner'
import { openTestRunStore } from '@pickle-spec/runner'
import type {
  StudioLatestResult,
  StudioLatestResults,
} from '@pickle-spec/studio'

// Loading a manifest reads its whole result set, so scanning is bounded.
// Older results beyond this many finished runs are reported as truncated.
const defaultLatestResultRunLimit = 50

type LatestResultsInput = {
  runLimit?: number
}

function newestFirst(left: TestRunSummary, right: TestRunSummary): number {
  const leftTime = left.finishedAt ?? left.startedAt
  const rightTime = right.finishedAt ?? right.startedAt
  return rightTime.localeCompare(leftTime) || right.id.localeCompare(left.id)
}

function resultKey(result: StudioLatestResult): string {
  return [
    result.specificationUri,
    result.scenarioId,
    result.examplesRowId ?? '',
    result.profileId,
  ].join('\u0000')
}

export async function loadLatestResults(
  root: string,
  input: LatestResultsInput = {},
): Promise<StudioLatestResults> {
  const store = openTestRunStore({ root })
  const runLimit = input.runLimit ?? defaultLatestResultRunLimit
  const finishedRuns = (await store.list())
    .filter((run) => run.finishedAt)
    .toSorted(newestFirst)
  const latest = new Map<string, StudioLatestResult>()
  const scanned = finishedRuns.slice(0, runLimit)
  for (const summary of scanned) {
    const manifest = await (
      await store.open(summary.id)
    ).materialize({
      finished: false,
    })
    for (const result of manifest.results) {
      const attempt = result.attempts.at(-1)
      if (!attempt) continue
      const entry: StudioLatestResult = {
        specificationUri: result.specification.uri,
        scenarioId: result.scenario.id ?? result.scenario.name,
        profileId: result.executionTargetProfile.id,
        scenarioName: result.scenario.name,
        state: result.state,
        runId: summary.id,
        attempt: attempt.attempt,
      }
      if (result.scenario.examplesRowId) {
        entry.examplesRowId = result.scenario.examplesRowId
      }
      if (summary.finishedAt) entry.finishedAt = summary.finishedAt
      const key = resultKey(entry)
      if (!latest.has(key)) latest.set(key, entry)
    }
  }
  return {
    results: [...latest.values()],
    scannedRuns: scanned.length,
    truncated: finishedRuns.length > scanned.length,
  }
}
