import {
  type ExplorationRecord,
  explorationRecordOf,
  type FindingConfirmationStatus,
  findingConfirmationStatus,
  findingProposalRequest,
  openTestRunStore,
  type TestRunSummary,
} from '@pickle-spec/runner'
import { loadPersistedRun } from '../run/execute-run'

export interface FindingConfirmation {
  findingId: string
  runId: string
  status: FindingConfirmationStatus
}

/** An exploration run's findings and the latest confirmation of each. */
export interface ExplorationFindings {
  runId: string
  profileId: string
  record: ExplorationRecord
  confirmations: FindingConfirmation[]
}

function newestFirst(left: TestRunSummary, right: TestRunSummary): number {
  return (
    right.startedAt.localeCompare(left.startedAt) ||
    right.id.localeCompare(left.id)
  )
}

/** The newest confirmation run of each finding of an exploration run. */
async function latestConfirmations(
  root: string,
  runId: string,
): Promise<FindingConfirmation[]> {
  const store = openTestRunStore({ root })
  const latest = new Map<string, TestRunSummary>()
  for (const summary of (await store.list()).toSorted(newestFirst)) {
    const marker = summary.exploration
    if (marker?.role !== 'confirm' || marker.runId !== runId) continue
    if (!marker.findingId || latest.has(marker.findingId)) continue
    latest.set(marker.findingId, summary)
  }
  return Promise.all(
    [...latest].map(async ([findingId, summary]) => {
      const manifest = await (
        await store.open(summary.id)
      ).materialize({ finished: false })
      return {
        findingId,
        runId: summary.id,
        status: findingConfirmationStatus(manifest),
      }
    }),
  )
}

/**
 * Reads the findings of an exploration run. Returns undefined for a run
 * that is not an exploration. Findings were redacted before they were
 * persisted.
 */
export async function readExplorationFindings(
  root: string,
  runId: string,
): Promise<ExplorationFindings | undefined> {
  const { manifest } = await loadPersistedRun(root, runId)
  if (manifest.exploration?.role !== 'explore') return undefined
  const record = explorationRecordOf(manifest)
  const result = manifest.results[0]
  if (!record || !result) return undefined
  return {
    runId,
    profileId: result.executionTargetProfile.id,
    record,
    confirmations: await latestConfirmations(root, runId),
  }
}

/** The Specification request text for one finding, or undefined. */
export async function readFindingProposalRequest(
  root: string,
  runId: string,
  findingId: string,
): Promise<string | undefined> {
  const { manifest } = await loadPersistedRun(root, runId)
  if (manifest.exploration?.role !== 'explore') return undefined
  const record = explorationRecordOf(manifest)
  const finding = record?.findings.find((item) => item.id === findingId)
  if (!record || !finding) return undefined
  return findingProposalRequest(finding, record)
}
