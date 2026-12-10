import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import {
  resolveLocalProjectStorage,
  reviewableVisualComparisonOutcomes,
  type TestArtifact,
  type TestResult,
  type TestStepResult,
  type VisualComparison,
} from '@pickle-spec/runner'
import { visualBaselinePath } from '@pickle-spec/spec'
import {
  type StudioVisualBaselineAcceptRequest,
  type StudioVisualBaselineAcceptResult,
  type StudioVisualBaselineGateway,
  StudioVisualBaselineRefusedError,
} from '@pickle-spec/studio'
import {
  decodePng,
  PngFormatError,
  projectFilePath,
  writeProjectFile,
} from '@pickle-spec/web'
import { loadPersistedRun } from '../run/execute-run'

/** Loads the results a persisted Test run recorded. */
export type PersistedRunResults = (
  runId: string,
) => Promise<readonly TestResult[]>

type ReviewedStep = {
  result: TestResult
  step: TestStepResult
  visual: VisualComparison
}

function refuse(message: string): never {
  throw new StudioVisualBaselineRefusedError(message)
}

async function persistedResults(
  loadResults: PersistedRunResults,
  runId: string,
): Promise<readonly TestResult[]> {
  try {
    return await loadResults(runId)
  } catch {
    return refuse(`Test run "${runId}" is not available in this project`)
  }
}

function matchesRequest(
  result: TestResult,
  request: StudioVisualBaselineAcceptRequest,
): boolean {
  return (
    result.specification.uri === request.specificationUri &&
    (result.scenario.id ?? result.scenario.name) === request.scenarioId &&
    result.scenario.examplesRowId === request.examplesRowId &&
    result.executionTargetProfile.id === request.profileId
  )
}

function isReviewable(outcome: VisualComparison['outcome']): boolean {
  return reviewableVisualComparisonOutcomes.some((value) => value === outcome)
}

async function reviewedStep(
  loadResults: PersistedRunResults,
  request: StudioVisualBaselineAcceptRequest,
): Promise<ReviewedStep> {
  const results = await persistedResults(loadResults, request.runId)
  const result = results.find((candidate) => matchesRequest(candidate, request))
  const attempt = result?.attempts.find(
    (candidate) => candidate.attempt === request.attempt,
  )
  const step = attempt?.steps.find(
    (candidate) => candidate.index === request.stepIndex,
  )
  if (!result || !step) {
    return refuse(
      `Test run "${request.runId}" has no step ${request.stepIndex + 1} in attempt ${request.attempt} of this Scenario`,
    )
  }
  const visual = step.visual
  if (!visual) {
    return refuse(`Step ${request.stepIndex + 1} is not a visual comparison`)
  }
  if (!isReviewable(visual.outcome)) {
    return refuse(
      `The "${visual.name}" screenshot has outcome "${visual.outcome}"; there is no new screenshot to accept`,
    )
  }
  return { result, step, visual }
}

/** Recomputes the baseline path; a recorded path is never trusted as is. */
function baselineOf(root: string, reviewed: ReviewedStep): string {
  const expected = visualBaselinePath(
    reviewed.result.specification.uri,
    reviewed.visual.name,
    reviewed.result.executionTargetProfile.id,
  )
  if (expected !== reviewed.visual.baseline) {
    return refuse(
      `The recorded baseline ${reviewed.visual.baseline} does not match its Specification and profile`,
    )
  }
  try {
    projectFilePath(root, expected)
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error))
  }
  return expected
}

function actualArtifact(reviewed: ReviewedStep): TestArtifact {
  const name = reviewed.visual.artifacts?.actual
  const artifact = reviewed.step.artifacts?.find(
    (candidate) => candidate.name === name,
  )
  if (!name || !artifact) {
    return refuse(
      `The actual "${reviewed.visual.name}" screenshot was not kept with this Test run`,
    )
  }
  return artifact
}

function containedIn(path: string, directory: string): boolean {
  return path.startsWith(`${directory}${sep}`)
}

/**
 * Reads the screenshot only from the owning run's artifact directory, with
 * the same realpath and no-follow checks as MCP artifact reads.
 */
async function readRunScreenshot(
  root: string,
  runId: string,
  artifact: TestArtifact,
): Promise<Uint8Array> {
  const outside = () =>
    refuse('The actual screenshot must stay inside its owning Test run')
  const artifactsDirectory = await realpath(
    resolve(resolveLocalProjectStorage(root).runsDirectory, runId, 'artifacts'),
  ).catch(outside)
  const physicalPath = await realpath(resolve(artifact.path)).catch(outside)
  if (!containedIn(physicalPath, artifactsDirectory)) outside()
  const checked = await stat(physicalPath)
  const handle = await open(
    physicalPath,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  )
  try {
    const opened = await handle.stat()
    if (opened.dev !== checked.dev || opened.ino !== checked.ino) {
      refuse('The actual screenshot changed while it was being read')
    }
    return new Uint8Array(await handle.readFile())
  } finally {
    await handle.close()
  }
}

function assertPng(bytes: Uint8Array, name: string): void {
  try {
    decodePng(bytes)
  } catch (error) {
    if (!(error instanceof PngFormatError)) throw error
    refuse(
      `The actual "${name}" screenshot is not a usable PNG image: ${error.message}`,
    )
  }
}

async function acceptVisualBaseline(
  root: string,
  loadResults: PersistedRunResults,
  request: StudioVisualBaselineAcceptRequest,
): Promise<StudioVisualBaselineAcceptResult> {
  const reviewed = await reviewedStep(loadResults, request)
  const baseline = baselineOf(root, reviewed)
  const bytes = await readRunScreenshot(
    root,
    request.runId,
    actualArtifact(reviewed),
  )
  assertPng(bytes, reviewed.visual.name)
  try {
    await writeProjectFile(root, baseline, bytes)
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('outside the project')
    ) {
      refuse(error.message)
    }
    throw error
  }
  return { baseline, bytes: bytes.byteLength }
}

/** Studio gateway that turns a reviewed screenshot into the project baseline. */
export function createStudioVisualBaselineGateway(
  root: string,
  loadResults: PersistedRunResults = async (runId) =>
    (await loadPersistedRun(root, runId)).manifest.results,
): StudioVisualBaselineGateway {
  return {
    accept: (request) => acceptVisualBaseline(root, loadResults, request),
  }
}
