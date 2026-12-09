import type {
  ExplorationFinding,
  ExplorationRecord,
} from '../execution/contracts/exploration-types'
import {
  finalScenarioAttempt,
  type TestResult,
} from '../execution/contracts/test-result-types'
import type { TestRunManifest } from './store/test-run-store-types'

/**
 * What a confirmation run says about a finding. `confirmed` means the
 * proposed Scenario failed on the current app; `not-reproduced` means it
 * passed. Anything else (a setup that did not pass, an infrastructure error,
 * a cancelled run) proves nothing and is `inconclusive`.
 */
export type FindingConfirmationStatus =
  | 'confirmed'
  | 'not-reproduced'
  | 'inconclusive'
  | 'running'

/** The exploration record of a run, from its exploration result. */
export function explorationRecordOf(
  manifest: Pick<TestRunManifest, 'results'>,
): ExplorationRecord | undefined {
  for (const result of manifest.results) {
    const record = finalScenarioAttempt(result).exploration
    if (record) return record
  }
  return undefined
}

function isSetupResult(result: TestResult): boolean {
  return finalScenarioAttempt(result).session?.role === 'setup'
}

/** Derives a finding's status from a finding confirmation run. */
export function findingConfirmationStatus(
  manifest: Pick<TestRunManifest, 'finishedAt' | 'results'>,
): FindingConfirmationStatus {
  if (!manifest.finishedAt) return 'running'
  const setups = manifest.results.filter(isSetupResult)
  const proposals = manifest.results.filter((result) => !isSetupResult(result))
  if (proposals.length === 0) return 'inconclusive'
  if (setups.some((result) => result.state !== 'passed')) return 'inconclusive'
  if (proposals.every((result) => result.state === 'failed')) return 'confirmed'
  if (proposals.every((result) => result.state === 'passed')) {
    return 'not-reproduced'
  }
  return 'inconclusive'
}

/**
 * The request text a finding sends to the Specification author. It asks for
 * a Scenario that fails while the problem exists, so a failing confirmation
 * run confirms the finding.
 */
export function findingProposalRequest(
  finding: ExplorationFinding,
  record: Pick<ExplorationRecord, 'session'>,
): string {
  const steps = finding.stepsToReproduce.map(
    (step, index) => `${index + 1}. ${step}`,
  )
  return [
    'Write a new Specification with one Scenario that reproduces a problem found while exploring the application.',
    'Follow the steps to reproduce, then check the expected behavior with Then steps.',
    'The Scenario must fail while the problem exists and pass once it is fixed.',
    '',
    `Problem (${finding.severity}): ${finding.title}`,
    ...(finding.url ? [`Page: ${finding.url}`] : []),
    'Steps to reproduce:',
    ...(steps.length > 0 ? steps : ['(none recorded)']),
    `Expected: ${finding.expected}`,
    `Actual: ${finding.actual}`,
    ...(record.session
      ? [
          '',
          `The steps assume the signed-in session "${record.session}". Tag the Feature with @pickle:session:${record.session} and do not sign in again.`,
        ]
      : []),
  ].join('\n')
}
