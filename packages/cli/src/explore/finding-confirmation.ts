import { isAbsolute, normalize } from 'node:path'
import { specificationStates } from '@pickle-spec/spec'
import type { ProjectRunOptions } from '../run/project-run/types'
import { readExplorationFindings } from './exploration-history'

/** Runs an unsaved proposal for one finding of an exploration run. */
export interface FindingConfirmationRequest {
  runId: string
  findingId: string
  /** Project-relative path the proposal would be written to. */
  uri: string
  /** The reviewed, unsaved proposal source. */
  source: string
}

function projectRelativeUri(uri: string): string {
  const normalized = normalize(uri)
  if (
    isAbsolute(normalized) ||
    normalized === '..' ||
    normalized.startsWith('../')
  ) {
    throw new Error(`Proposal path must stay inside the project: ${uri}`)
  }
  return normalized
}

/**
 * The run options of a finding confirmation run: a normal Test run of the
 * unsaved proposal, on the profile the exploration used, in any
 * Specification state (a new proposal is usually a draft). The proposal is
 * read from memory; nothing is written to the project.
 */
export async function findingConfirmationRunOptions(
  root: string,
  request: FindingConfirmationRequest,
): Promise<ProjectRunOptions> {
  const exploration = await readExplorationFindings(root, request.runId)
  if (!exploration) {
    throw new Error(`Test run ${request.runId} is not an exploration`)
  }
  if (
    !exploration.record.findings.some(
      (finding) => finding.id === request.findingId,
    )
  ) {
    throw new Error(
      `Finding ${request.findingId} was not found in ${request.runId}`,
    )
  }
  const uri = projectRelativeUri(request.uri)
  return {
    profiles: [exploration.profileId],
    specificationUris: [uri],
    inlineSpecifications: [{ uri, source: request.source }],
    selection: { states: [...specificationStates] },
    exploration: {
      role: 'confirm',
      runId: request.runId,
      findingId: request.findingId,
    },
  }
}
