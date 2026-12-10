/**
 * Marks a Test run that `pickle explore` recorded (`explore`) or that ran an
 * unsaved proposal to confirm one of its findings (`confirm`). Suite health
 * and latest-result views exclude every run that carries this marker.
 */
export interface TestRunExploration {
  role: 'explore' | 'confirm'
  /** Confirmation runs: the exploration run whose finding they confirm. */
  runId?: string
  /** Confirmation runs: the confirmed finding's ID in that run. */
  findingId?: string
}

export const explorationSeverities = [
  'critical',
  'high',
  'medium',
  'low',
] as const

export type ExplorationSeverity = (typeof explorationSeverities)[number]

export const explorationStopReasons = [
  'agent-done',
  'max-steps',
  'timeout',
  'cancelled',
  'error',
] as const

export type ExplorationStopReason = (typeof explorationStopReasons)[number]

/** One suspected problem the explorer saw. It is unconfirmed until a proposed Scenario fails. */
export interface ExplorationFinding {
  /** Stable within the run: `f1`, `f2`, … */
  id: string
  title: string
  severity: ExplorationSeverity
  expected: string
  actual: string
  /** Page location where the explorer saw it. */
  url?: string
  /** "Open /" followed by each action that ran before the finding. */
  stepsToReproduce: string[]
  /** 0-based index of the exploration step whose screenshot shows the finding. */
  stepIndex: number
}

/**
 * The `--changed-since` focus hint an exploration received. Only the ref and
 * the number of changed paths are recorded; the paths themselves are not.
 */
export interface ExplorationChangedSince {
  /** The git ref the changed paths were compared against. */
  ref: string
  /** Changed paths found; at most 50 of them were passed to the explorer. */
  pathCount: number
}

/** The findings record of an exploration, stored on its Scenario attempt. */
export interface ExplorationRecord {
  version: 1
  goal?: string
  /** Origin and path of the explored base URL; no credentials, query, or fragment. */
  baseUrl: string
  stopReason: ExplorationStopReason
  maxSteps: number
  timeoutMs: number
  /** Session whose setup Scenario ran first and whose state the explorer reused. */
  session?: string
  /** Present when the exploration ran with `--changed-since`. */
  changedSince?: ExplorationChangedSince
  findings: ExplorationFinding[]
}
