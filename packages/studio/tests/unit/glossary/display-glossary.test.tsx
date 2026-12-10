import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import {
  cacheOutcomeLabel,
  cacheWriteLabel,
  displayGlossary,
  glossaryTermOrder,
  replayDivergenceHeadline,
  replayStopReasonLabel,
  replayStopSummary,
} from '../../../src/features/glossary/display-glossary'
import {
  GlossaryPopover,
  GlossaryTerm,
} from '../../../src/features/glossary/glossary-term'

test('keeps one plain-language entry for each required domain term', () => {
  expect(glossaryTermOrder.map((id) => displayGlossary[id].term)).toEqual([
    'Adaptive fallback',
    'Cache outcome',
    'Cache write',
    'Replay divergence',
    'Sealed prefix',
    'Infrastructure error',
    'Setup Scenario',
    'Session',
    'Secret handle',
  ])
  for (const id of glossaryTermOrder) {
    expect(displayGlossary[id].label.length).toBeGreaterThan(0)
    expect(displayGlossary[id].description.length).toBeGreaterThan(20)
  }
  expect(displayGlossary['adaptive-fallback'].description).toContain(
    'never as Replay',
  )
})

test('labels Cache outcomes and Replay divergence in plain language', () => {
  expect(cacheOutcomeLabel('hit')).toBe('Replayed from cache')
  expect(cacheOutcomeLabel('fallback')).toBe('Replay fell back to AI')
  expect(cacheOutcomeLabel()).toBe('Not recorded')
  expect(replayDivergenceHeadline(4, 'continued-same-attempt')).toBe(
    "Replay didn't match at step 4 → AI took over",
  )
  expect(replayDivergenceHeadline(1, 'restarted-next-attempt')).toBe(
    "Replay didn't match at step 1 → AI restarted the Scenario",
  )
})

test('labels why Replay stopped and what happened to the cached path', () => {
  expect(cacheWriteLabel('unconfirmed')).toBe('Repair needs review')
  expect(cacheWriteLabel('kept')).toBe('Kept as it was')
  expect(cacheWriteLabel()).toBe('Not recorded')
  expect(replayStopReasonLabel('target-not-found')).toBe(
    'Cached target not found',
  )
  expect(
    replayStopSummary({
      reason: 'target-not-found',
      stepIndex: 2,
      handoff: 'resumed',
    }),
  ).toBe(
    'Cached target not found at step 3 → AI resumed from that step (target-not-found)',
  )
  expect(replayStopSummary({ reason: 'invalid-entry' })).toBe(
    'Cached path is not usable (invalid-entry)',
  )
})

test('exposes a keyboard-reachable explanation that names the domain term', () => {
  const markup = renderToStaticMarkup(
    <GlossaryTerm id="sealed-prefix">Steps already replayed</GlossaryTerm>,
  )
  expect(markup).toContain('Steps already replayed')
  expect(markup).toContain('<button')
  expect(markup).toContain('aria-label="About Sealed prefix"')
})

test('renders one "What does this mean?" trigger', () => {
  const markup = renderToStaticMarkup(<GlossaryPopover />)
  expect(markup.match(/What does this mean\?/g)).toHaveLength(1)
})
