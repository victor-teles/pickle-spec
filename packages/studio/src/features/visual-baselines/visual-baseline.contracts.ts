/**
 * Identifies one visual comparison step in a persisted Test run. The client
 * never sends a file path: the gateway derives the baseline and the source
 * screenshot from the run's own result.
 */
export interface StudioVisualBaselineAcceptRequest {
  runId: string
  specificationUri: string
  scenarioId: string
  examplesRowId?: string
  profileId: string
  attempt: number
  /** 0-based index of the visual step in the attempt. */
  stepIndex: number
  /** Set only after the person reviewed the change and confirmed it. */
  confirmed: true
}

export interface StudioVisualBaselineAcceptResult {
  /** Project-relative path of the baseline that was written. */
  baseline: string
  bytes: number
}

export interface StudioVisualBaselineGateway {
  accept(
    request: StudioVisualBaselineAcceptRequest,
  ): Promise<StudioVisualBaselineAcceptResult>
}
