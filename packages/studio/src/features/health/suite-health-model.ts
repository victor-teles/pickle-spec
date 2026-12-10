import type {
  ExecutionCacheUncacheableReason,
  SuiteHealth,
  SuiteHealthDistribution,
  SuiteHealthRatio,
} from '@pickle-spec/runner'
import { durationLabel } from '../runs/run-format'

/** The value Studio shows for a figure that was not measured. Never 0. */
export const missingValue = '—'

export type SuiteHealthTileId =
  | 'pass-rate'
  | 'flake-rate'
  | 'run-duration'
  | 'scenario-duration'
  | 'cache-hit-rate'
  | 'inferences'
  | 'cost'

export type SuiteHealthTile = {
  id: SuiteHealthTileId
  label: string
  /** The figure, or `missingValue`. */
  value: string
  /** Numerator and denominator, or why the figure is missing. */
  detail: string
  /** Data left out of the denominator, when any. */
  note?: string
  missing: boolean
}

const uncacheableReasonLabels: Record<ExecutionCacheUncacheableReason, string> =
  {
    'application-revision-missing': 'no application revision',
    'bound-parameter-value': 'bound parameter values',
    'non-deterministic-action': 'a non-deterministic action',
    'non-deterministic-assertion': 'a non-deterministic assertion',
    'payload-validation-failed': 'an invalid cache payload',
    'entry-too-large': 'an entry too large to store',
  }

function plural(count: number, singular: string, pluralForm?: string): string {
  return `${count} ${count === 1 ? singular : (pluralForm ?? `${singular}s`)}`
}

/** A percentage with one decimal, or `missingValue` for a zero denominator. */
export function percentLabel(ratio: SuiteHealthRatio): string {
  if (ratio.total === 0) return missingValue
  return `${((ratio.count / ratio.total) * 100).toFixed(1)}%`
}

function joined(
  parts: readonly (string | undefined)[],
  separator = ' · ',
): string | undefined {
  const present = parts.filter((part): part is string => Boolean(part))
  return present.length > 0 ? present.join(separator) : undefined
}

function notCounted(
  parts: readonly (string | undefined)[],
): string | undefined {
  const excluded = joined(parts, ', ')
  return excluded ? `Not counted: ${excluded}` : undefined
}

function excludedResultsNote(health: SuiteHealth): string | undefined {
  const { skipped, cancelled } = health.results
  return notCounted([
    skipped > 0 ? `${skipped} skipped` : undefined,
    cancelled > 0 ? `${cancelled} cancelled` : undefined,
  ])
}

const noExecutedResults = 'No executed Test results in this window.'

function passRateTile(health: SuiteHealth): SuiteHealthTile {
  const ratio = { count: health.results.passed, total: health.results.executed }
  const runs = health.runsPassed
  const runsNote =
    runs.total > 0
      ? `Runs passed: ${runs.count} of ${plural(runs.total, 'run')}`
      : undefined
  return {
    id: 'pass-rate',
    label: 'Pass rate',
    value: percentLabel(ratio),
    detail:
      ratio.total === 0
        ? noExecutedResults
        : `${ratio.count} of ${plural(ratio.total, 'executed Test result')} passed`,
    note: joined([runsNote, excludedResultsNote(health)]),
    missing: ratio.total === 0,
  }
}

function flakeRateTile(health: SuiteHealth): SuiteHealthTile {
  const ratio = { count: health.results.flaky, total: health.results.executed }
  return {
    id: 'flake-rate',
    label: 'Flake rate',
    value: percentLabel(ratio),
    detail:
      ratio.total === 0
        ? noExecutedResults
        : `${ratio.count} of ${plural(ratio.total, 'executed Test result')} passed only after a retry`,
    missing: ratio.total === 0,
  }
}

function durationTile(
  id: 'run-duration' | 'scenario-duration',
  distribution: SuiteHealthDistribution,
  denominator: string,
  missingDetail: string,
): SuiteHealthTile {
  const label = id === 'run-duration' ? 'Run duration' : 'Scenario duration'
  if (distribution.medianMs === undefined) {
    return {
      id,
      label,
      value: missingValue,
      detail: missingDetail,
      missing: true,
    }
  }
  return {
    id,
    label,
    value: `${durationLabel(distribution.medianMs)} median`,
    detail: `p95 ${durationLabel(distribution.p95Ms)} · ${plural(distribution.count, denominator)}`,
    missing: false,
  }
}

function uncacheableNote(health: SuiteHealth): string | undefined {
  const { uncacheable, uncacheableReasons } = health.cache
  if (uncacheable === 0) return undefined
  const explained = uncacheableReasons.reduce(
    (total, entry) => total + entry.count,
    0,
  )
  const reasons = [
    ...uncacheableReasons.map(
      (entry) => `${entry.count} ${uncacheableReasonLabels[entry.reason]}`,
    ),
    uncacheable > explained
      ? `${uncacheable - explained} without a recorded reason`
      : undefined,
  ]
  return `${uncacheable} not cacheable (${joined(reasons, ', ')})`
}

function cacheExclusionsNote(health: SuiteHealth): string | undefined {
  const { refreshes, notRecorded } = health.cache
  return notCounted([
    refreshes > 0
      ? plural(refreshes, 'cache refresh', 'cache refreshes')
      : undefined,
    uncacheableNote(health),
    notRecorded > 0
      ? `${plural(notRecorded, 'attempt')} without a Cache outcome`
      : undefined,
  ])
}

function cacheHitRateTile(health: SuiteHealth): SuiteHealthTile {
  const { hits, partialHits, lookups } = health.cache
  const ratio = { count: hits, total: lookups }
  return {
    id: 'cache-hit-rate',
    label: 'Cache hit rate',
    value: percentLabel(ratio),
    detail:
      lookups === 0
        ? 'No attempt looked up the Execution cache in this window.'
        : `${hits} of ${plural(lookups, 'cache lookup')} replayed completely · ${partialHits} partial`,
    note: cacheExclusionsNote(health),
    missing: lookups === 0,
  }
}

function inferencesTile(health: SuiteHealth): SuiteHealthTile {
  const inference = health.inference
  if (inference.total === undefined || inference.perRunMean === undefined) {
    return {
      id: 'inferences',
      label: 'Inferences',
      value: missingValue,
      detail: 'No attempt in this window recorded an inference count.',
      missing: true,
    }
  }
  const perRun = Number.isInteger(inference.perRunMean)
    ? String(inference.perRunMean)
    : inference.perRunMean.toFixed(1)
  return {
    id: 'inferences',
    label: 'Inferences',
    value: String(inference.total),
    detail: `${perRun} per run · ${plural(inference.recordedRuns, 'run')}, all attempts`,
    note: notCounted([
      inference.unrecordedRuns > 0
        ? `${plural(inference.unrecordedRuns, 'run')} without a recorded count`
        : undefined,
    ]),
    missing: false,
  }
}

function costTile(): SuiteHealthTile {
  return {
    id: 'cost',
    label: 'Measured cost',
    value: missingValue,
    detail: 'Not recorded. Test runs do not record token usage or cost.',
    missing: true,
  }
}

/** The suite health figures in display order, each with its denominator. */
export function suiteHealthTiles(health: SuiteHealth): SuiteHealthTile[] {
  return [
    passRateTile(health),
    flakeRateTile(health),
    durationTile(
      'run-duration',
      health.duration.run,
      'run',
      'No finished Test runs in this window.',
    ),
    durationTile(
      'scenario-duration',
      health.duration.scenario,
      'executed Test result',
      noExecutedResults,
    ),
    cacheHitRateTile(health),
    inferencesTile(health),
    costTile(),
  ]
}

/** One line describing which runs the window measured. */
export function suiteHealthWindowSummary(health: SuiteHealth): string {
  const window = health.window
  const scope = joined([
    window.suite ? `suite ${window.suite}` : undefined,
    window.profile ? `target ${window.profile}` : undefined,
    window.revision ? `revision ${shortRevision(window.revision)}` : undefined,
  ])
  const counted = `${plural(window.countedRuns, 'finished Test run')}${scope ? ` (${scope})` : ''}`
  const parts = [
    window.truncated
      ? `Newest ${counted}; older runs are not counted`
      : `${counted}, all in history`,
    window.foldedShardRuns > 0
      ? `${plural(window.foldedShardRuns, 'shard run')} counted through their merged run`
      : undefined,
    window.partialShardRuns > 0
      ? `${plural(window.partialShardRuns, 'run')} ${window.partialShardRuns === 1 ? 'is' : 'are'} a single shard without a merged run`
      : undefined,
  ]
  return `${joined(parts)}.`
}

/** Empty-state text when no finished Test run matches the window. */
export function suiteHealthEmptyMessage(filters: {
  suite?: string
  profile?: string
  revision?: string
}): string {
  if (filters.revision) {
    return `No finished Test run recorded revision ${shortRevision(filters.revision)} with this suite and target. Choose another revision or filter.`
  }
  if (filters.suite || filters.profile) {
    return 'No finished Test runs match this suite and target. Choose another filter or run the suite.'
  }
  return 'Suite health appears after the first Test run finishes. Runs still in progress are not counted.'
}

/** Width of a duration bar, as a percentage of the longest value. */
export function barWidthPercent(value: number, longest: number): number {
  if (longest <= 0) return 0
  return Math.max(2, Math.round((value / longest) * 100))
}

const commitHash = /^[0-9a-f]{12,64}$/i

/** A commit hash shortened to 7 characters; other revisions stay whole. */
export function shortRevision(revision: string): string {
  return commitHash.test(revision) ? revision.slice(0, 7) : revision
}

/**
 * Revision filter choices: the revisions the unfiltered window records,
 * plus the selected one so the menu can always name it. Empty when no run
 * records a revision and none is selected.
 */
export function suiteHealthRevisionOptions(
  health?: SuiteHealth,
  selected?: string,
): { value: string; label: string }[] {
  const revisions = (health?.window.revisions ?? []).map(
    (entry) => entry.revision,
  )
  if (selected && !revisions.includes(selected)) revisions.push(selected)
  return revisions.map((revision) => ({
    value: revision,
    label: shortRevision(revision),
  }))
}
