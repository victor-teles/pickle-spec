import type { CacheOutcome, TestResultState } from '@pickle-spec/runner'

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
  | 'divergence'
  | 'sealed-prefix'
  | 'infrastructure-error'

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
  }

export const glossaryTermOrder: readonly GlossaryTermId[] = [
  'adaptive-fallback',
  'cache-outcome',
  'divergence',
  'sealed-prefix',
  'infrastructure-error',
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
