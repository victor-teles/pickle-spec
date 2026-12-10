import type {
  CacheOutcome,
  CacheWriteOutcome,
  ReplayStop,
  ReplayStopReason,
  TestResultState,
} from '@pickle-spec/runner'

/**
 * Single source of user-facing wording for Pickle Spec domain terms.
 *
 * Domain terms stay unchanged in run data, contracts, and documentation.
 * Studio renders the plain-language `label` and `description` from here so
 * tooltips, the "What does this mean?" popover, and labels never drift apart.
 */
export type GlossaryTermId =
  | 'adaptive-fallback'
  | 'cache-outcome'
  | 'cache-write'
  | 'divergence'
  | 'sealed-prefix'
  | 'infrastructure-error'
  | 'setup-scenario'
  | 'session'
  | 'secret-handle'

export type GlossaryEntry = {
  id: GlossaryTermId
  /** Domain term exactly as it appears in data and docs. */
  term: string
  /** Short plain-language label for compact UI. */
  label: string
  /** One or two sentences explaining what happened and why it matters. */
  description: string
}

export const displayGlossary: Readonly<Record<GlossaryTermId, GlossaryEntry>> =
  {
    'adaptive-fallback': {
      id: 'adaptive-fallback',
      term: 'Adaptive fallback',
      label: 'AI took over',
      description:
        'Replay stopped matching the application, so Adaptive mode used model inference to finish the Scenario. The result counts as Adaptive, never as Replay.',
    },
    'cache-outcome': {
      id: 'cache-outcome',
      term: 'Cache outcome',
      label: 'Cache use',
      description:
        'How this attempt used the local Execution cache: a stored plan was replayed (hit), partly replayed (partial hit), not found (miss), rebuilt on purpose (refresh), abandoned for Adaptive (fallback), or could not be stored (uncacheable).',
    },
    'cache-write': {
      id: 'cache-write',
      term: 'Cache write',
      label: 'Cached path',
      description:
        'What this run did to the cached path: saved a new one, left it unchanged, kept it after Replay stopped, recorded a repair that needs review before it replaces the cached path (unconfirmed), removed an invalid entry (evicted), wrote nothing, or found a cacheable path that a read-only run (CI) did not write (would update).',
    },
    divergence: {
      id: 'divergence',
      term: 'Replay divergence',
      label: "Replay didn't match",
      description:
        'The application no longer matched the cached plan at a step, so Replay could not continue deterministically from there.',
    },
    'sealed-prefix': {
      id: 'sealed-prefix',
      term: 'Sealed prefix',
      label: 'Steps already replayed',
      description:
        'Steps before the divergence that Replay completed without model inference. They are kept as-is; only later steps run again.',
    },
    'infrastructure-error': {
      id: 'infrastructure-error',
      term: 'Infrastructure error',
      label: "Couldn't run",
      description:
        'The browser, device, adapter, or runner failed before the Scenario could be judged. The application was not proven wrong; check Diagnostics, fix the environment, and run again.',
    },
    'setup-scenario': {
      id: 'setup-scenario',
      term: 'Setup Scenario',
      label: 'Signs in first',
      description:
        'A Scenario tagged @pickle:setup:<session> that runs once per Test run and target, before the Scenarios that reuse its session. If it does not pass, those Scenarios are skipped.',
    },
    session: {
      id: 'session',
      term: 'Session',
      label: 'Reused sign-in',
      description:
        'Browser state, such as cookies, that a Setup Scenario captured. Scenarios tagged @pickle:session:<session> start from it instead of signing in again. It stays encrypted in memory and is never saved with results.',
    },
    'secret-handle': {
      id: 'secret-handle',
      term: 'Secret handle',
      label: 'Hidden value',
      description:
        'A <secret:NAME> placeholder in a step. Pickle Spec fills the stored credential straight into the page and never sends it to the model; results show only the handle.',
    },
  }

export const glossaryTermOrder: readonly GlossaryTermId[] = [
  'adaptive-fallback',
  'cache-outcome',
  'cache-write',
  'divergence',
  'sealed-prefix',
  'infrastructure-error',
  'setup-scenario',
  'session',
  'secret-handle',
]

const cacheOutcomeLabels: Readonly<Record<CacheOutcome, string>> = {
  hit: 'Replayed from cache',
  'partial-hit': 'Partly replayed from cache',
  miss: 'No cached plan',
  refresh: 'Cache refreshed',
  fallback: 'Replay fell back to AI',
  uncacheable: 'Not cacheable',
}

/** Plain-language label for a Cache outcome; the raw value stays in data. */
export function cacheOutcomeLabel(outcome?: CacheOutcome): string {
  return outcome ? cacheOutcomeLabels[outcome] : 'Not recorded'
}

const cacheWriteLabels: Readonly<Record<CacheWriteOutcome, string>> = {
  saved: 'Saved',
  kept: 'Kept as it was',
  unconfirmed: 'Repair needs review',
  evicted: 'Invalid entry removed',
  unchanged: 'Unchanged',
  'not-written': 'Nothing written',
  'would-update': 'Would update (read-only run)',
}

/** Plain-language label for a Cache write outcome. */
export function cacheWriteLabel(outcome?: CacheWriteOutcome): string {
  return outcome ? cacheWriteLabels[outcome] : 'Not recorded'
}

const replayStopReasonLabels: Readonly<Record<ReplayStopReason, string>> = {
  'target-not-found': 'Cached target not found',
  'ambiguous-target': 'Cached target matched several elements',
  'action-failed': 'Cached action failed',
  'end-state-mismatch': 'Page did not reach the cached state',
  'viewport-changed': 'Viewport changed',
  'missing-entry': 'No cached path yet',
  'invalid-entry': 'Cached path is not usable',
  gap: 'Reached the end of the cached path',
  retry: 'Retried after Replay stopped',
}

/** Plain-language label for why Replay stopped; the raw value stays in data. */
export function replayStopReasonLabel(reason: ReplayStopReason): string {
  return replayStopReasonLabels[reason]
}

const handoffLabels: Readonly<
  Record<NonNullable<ReplayStop['handoff']>, string>
> = {
  resumed: 'AI resumed from that step',
  restarted: 'AI restarted the Scenario',
  none: 'no AI hand-off',
}

/**
 * One line for where and why Replay stopped and what happened next, e.g.
 * "Cached target not found at step 3 → AI resumed from that step
 * (target-not-found)". The raw reason stays visible for search and support.
 */
export function replayStopSummary(stop: ReplayStop): string {
  const at =
    stop.stepIndex === undefined ? '' : ` at step ${stop.stepIndex + 1}`
  const next = stop.handoff ? ` → ${handoffLabels[stop.handoff]}` : ''
  return `${replayStopReasonLabel(stop.reason)}${at}${next} (${stop.reason})`
}

/** Headline for a Replay divergence that ended in Adaptive fallback. */
export function replayDivergenceHeadline(
  stepNumber: number,
  fallback: 'continued-same-attempt' | 'restarted-next-attempt',
): string {
  return fallback === 'continued-same-attempt'
    ? `Replay didn't match at step ${stepNumber} → AI took over`
    : `Replay didn't match at step ${stepNumber} → AI restarted the Scenario`
}

/** Heading for the failure explanation block, keyed by exact result state. */
export function failureHeadline(
  state: Extract<TestResultState, 'failed' | 'infrastructure-error'>,
): string {
  return state === 'infrastructure-error'
    ? "Why it couldn't run"
    : 'Why it failed'
}
