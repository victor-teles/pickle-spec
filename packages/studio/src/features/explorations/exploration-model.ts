import type {
  ExplorationFinding,
  ExplorationStopReason,
  TestRunManifest,
} from '@pickle-spec/runner'
import type {
  StudioExploration,
  StudioFindingConfirmation,
} from './exploration.contracts'

export type FindingStatusView = {
  label: string
  variant: 'default' | 'failed' | 'passed' | 'running'
  description: string
}

const unconfirmed: FindingStatusView = {
  label: 'Unconfirmed',
  variant: 'default',
  description:
    'Propose a Specification and run it. The finding is confirmed only when the proposed Scenario fails on the current app.',
}

const statusViews: Record<
  StudioFindingConfirmation['status'],
  FindingStatusView
> = {
  confirmed: {
    label: 'Confirmed',
    variant: 'failed',
    description: 'The proposed Scenario failed on the current app.',
  },
  'not-reproduced': {
    label: 'Not reproduced',
    variant: 'passed',
    description:
      'The proposed Scenario passed, so it does not show the problem. Review the proposal or the finding.',
  },
  inconclusive: {
    label: 'Inconclusive',
    variant: 'default',
    description:
      'The confirmation run did not finish cleanly, so it proves nothing. Open it to see why.',
  },
  running: {
    label: 'Confirming',
    variant: 'running',
    description: 'The confirmation run is still running.',
  },
}

export function findingConfirmation(
  exploration: StudioExploration,
  findingId: string,
): StudioFindingConfirmation | undefined {
  return exploration.confirmations.find(
    (confirmation) => confirmation.findingId === findingId,
  )
}

export function findingStatusView(
  confirmation?: StudioFindingConfirmation,
): FindingStatusView {
  return confirmation ? statusViews[confirmation.status] : unconfirmed
}

/** The screenshot recorded at the step where the explorer saw the finding. */
export function findingScreenshotPath(
  manifest: Pick<TestRunManifest, 'results'>,
  finding: Pick<ExplorationFinding, 'stepIndex'>,
): string | undefined {
  const attempt = manifest.results[0]?.attempts.at(-1)
  const step = attempt?.steps[finding.stepIndex]
  return step?.artifacts?.find((artifact) => artifact.kind === 'screenshot')
    ?.path
}

const stopReasonLabels: Record<ExplorationStopReason, string> = {
  'agent-done': 'The explorer finished the goal',
  'max-steps': 'Reached the step limit',
  timeout: 'Reached the time limit',
  cancelled: 'Cancelled',
  error: 'Stopped with an error',
}

export function stopReasonLabel(reason: ExplorationStopReason): string {
  return stopReasonLabels[reason]
}

/**
 * Unsaved proposals stay in memory while Studio is open, so a reviewer can
 * run a proposal, read the confirmation run, and come back to accept it
 * without another model call. Nothing here is written to the project.
 */
export type FindingProposalDraft = { uri: string; diff: string; source: string }

const proposalDrafts = new Map<string, FindingProposalDraft>()

function draftKey(runId: string, findingId: string): string {
  return `${runId}\u0000${findingId}`
}

export function proposalDraft(
  runId: string,
  findingId: string,
): FindingProposalDraft | undefined {
  return proposalDrafts.get(draftKey(runId, findingId))
}

export function saveProposalDraft(
  runId: string,
  findingId: string,
  draft?: FindingProposalDraft,
): void {
  if (draft) proposalDrafts.set(draftKey(runId, findingId), draft)
  else proposalDrafts.delete(draftKey(runId, findingId))
}
