import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import {
  SuiteHealthPanel,
  type SuiteHealthPanelProps,
} from '../../../src/features/health/suite-health-section'
import { suiteHealthScenarioLink } from '../../../src/features/health/suite-health-links'
import type { StudioProject } from '../../../src/server/contracts'
import {
  emptyHealth,
  measuredHealth,
  scenarioFigure,
  unmeasuredHealth,
} from './suite-health-fixtures'

function render(overrides: Partial<SuiteHealthPanelProps>): string {
  return renderToStaticMarkup(
    <SuiteHealthPanel
      state={{ kind: 'loading' }}
      query={{ runs: 20 }}
      options={{
        suites: [{ value: 'smoke', label: 'smoke' }],
        profiles: [{ value: 'chrome', label: 'chrome' }],
      }}
      onQueryChange={() => {}}
      onOpenRun={() => {}}
      {...overrides}
    />,
  )
}

function text(markup: string): string {
  return markup.replaceAll(/<[^>]+>/g, ' ').replaceAll(/\s+/g, ' ')
}

function tileMarkup(markup: string, id: string): string {
  const match = markup.match(
    new RegExp(`<div data-tile="${id}"[^>]*>(.*?)</div>`),
  )
  if (!match?.[1]) throw new Error(`Missing tile ${id}`)
  return match[1]
}

test('shows controls and a loading state before figures arrive', () => {
  const markup = render({})

  expect(markup).toContain('aria-labelledby="suite-health-title"')
  expect(markup).toContain('Suite health')
  expect(markup).toContain('Window: last 20 runs')
  expect(markup).toContain('Suite: All')
  expect(markup).toContain('Target: All')
  expect(markup).toContain('aria-label="Loading suite health"')
  expect(markup).not.toContain('Suite health figures')
})

test('renders every figure with its denominator', () => {
  const markup = render({
    state: { kind: 'ready', health: measuredHealth() },
    query: { runs: 20, suite: 'smoke' },
  })
  const content = text(markup)

  expect(markup).toContain('Suite: smoke')
  expect(markup).toContain('aria-label="Suite health figures"')
  expect(content).toContain(
    'Pass rate 75.0% 9 of 12 executed Test results passed',
  )
  expect(content).toContain(
    'Flake rate 8.3% 1 of 12 executed Test results passed only after a retry',
  )
  expect(content).toContain('Run duration 12.0 s median p95 18.5 s · 4 runs')
  expect(content).toContain(
    'Cache hit rate 62.5% 5 of 8 cache lookups replayed completely · 1 partial',
  )
  expect(content).toContain('Inferences 30 7.5 per run · 4 runs, all attempts')
  expect(content).toContain('2 shard runs counted through their merged run')
  expect(tileMarkup(markup, 'cost')).toContain('Not measured')
  expect(tileMarkup(markup, 'cost')).toContain('Not recorded')
  // Details stay collapsed until requested.
  expect(markup).toContain('Scenario and run details')
  expect(markup).not.toContain('Runs in this window')
})

test('marks unmeasured figures as missing instead of zero', () => {
  const markup = render({
    state: { kind: 'ready', health: unmeasuredHealth() },
  })

  for (const id of [
    'pass-rate',
    'flake-rate',
    'run-duration',
    'scenario-duration',
    'cache-hit-rate',
    'inferences',
    'cost',
  ]) {
    const tile = tileMarkup(markup, id)
    expect(tile).toContain('<span aria-hidden="true">—</span>')
    expect(tile).toContain('Not measured')
    expect(tile).not.toContain('0.0%')
  }
  expect(markup).toContain('data-missing="true"')
  expect(text(markup)).toContain('No executed Test results in this window.')
})

test('explains an empty window instead of showing figures', () => {
  const empty = render({ state: { kind: 'ready', health: emptyHealth() } })
  expect(text(empty)).toContain(
    'Suite health appears after the first Test run finishes.',
  )
  expect(empty).not.toContain('Suite health figures')

  const filtered = render({
    state: { kind: 'ready', health: emptyHealth() },
    query: { runs: 10, profile: 'chrome' },
  })
  expect(filtered).toContain('Window: last 10 runs')
  expect(text(filtered)).toContain(
    'No finished Test runs match this suite and target.',
  )
})

function revisionTrigger(markup: string) {
  const match = markup.match(/<button([^>]*)>(Revision: [^<]*)<\/button>/)
  if (!match?.[1] || !match[2]) throw new Error('Missing Revision menu')
  return { label: match[2], disabled: /\sdisabled=""/.test(match[1]) }
}

test('offers a Revision menu when runs in the window record a revision', () => {
  const markup = render({ state: { kind: 'ready', health: measuredHealth() } })
  expect(revisionTrigger(markup)).toEqual({
    label: 'Revision: All',
    disabled: false,
  })
})

test('names the selected revision by its short hash', () => {
  const revision = '3f9c2a17b8e4d6051c2a9e7f4b3d8a6c5e1f0b92'
  const health = measuredHealth()
  health.window = { ...health.window, revision }
  const markup = render({
    state: { kind: 'ready', health },
    query: { runs: 20, revision },
  })

  expect(revisionTrigger(markup).label).toBe('Revision: 3f9c2a1')
  expect(text(markup)).toContain('(revision 3f9c2a1)')
})

test('disables the Revision menu when no run records a revision', () => {
  expect(
    revisionTrigger(
      render({ state: { kind: 'ready', health: unmeasuredHealth() } }),
    ),
  ).toEqual({ label: 'Revision: None recorded', disabled: true })
  // While figures load there is no revision list to choose from yet.
  expect(revisionTrigger(render({}))).toEqual({
    label: 'Revision: All',
    disabled: true,
  })
})

test('reports a load failure without figures', () => {
  const markup = render({
    state: { kind: 'error', message: 'Suite health is unavailable' },
  })

  expect(markup).toContain('role="alert"')
  expect(text(markup)).toContain(
    'Suite health could not be loaded: Suite health is unavailable',
  )
  expect(markup).not.toContain('Suite health figures')
})

test('lists Scenario rankings and runs in the window when details are open', () => {
  const markup = render({
    state: { kind: 'ready', health: measuredHealth() },
    detailsOpen: true,
    scenarioLink: () => ({
      href: '/specifications/checkout/scenarios/pay',
      onOpen: () => {},
    }),
  })
  const content = text(markup)

  expect(markup).toContain('aria-label="Slowest Scenarios"')
  expect(markup).toContain('aria-label="Flakiest Scenarios"')
  expect(markup).toContain('aria-label="Most inferences"')
  expect(markup).toContain('href="/specifications/checkout/scenarios/pay"')
  expect(content).toContain('Pay for the order')
  expect(content).toContain('25.0% 1 of 4 executed')
  expect(content).toContain('12 4 results, all attempts')
  expect(markup).toContain('aria-label="Runs in this suite health window"')
  expect(content).toContain('run-merged · merged from 2 shards')
  expect(content).toContain('2 of 3')
  expect(markup).toContain('aria-label="Inspect Test run run-adaptive"')
  // The Adaptive run with no executed result, cache lookup, or inference
  // count shows each as missing.
  const adaptiveRow = markup.slice(markup.indexOf('run-adaptive'))
  expect(adaptiveRow.match(/>—</g)?.length).toBeGreaterThanOrEqual(4)
})

test('links a ranked Scenario only when the project still has it', () => {
  const project: StudioProject = {
    name: 'shop',
    root: '/shop',
    profiles: ['chrome'],
    suites: [],
    specifications: [
      {
        id: 'checkout',
        name: 'Checkout',
        uri: 'features/checkout.feature',
        scenarios: [{ id: 'pay', name: 'Pay for the order' }],
      },
    ],
  }
  const routes: unknown[] = []

  const link = suiteHealthScenarioLink(project, scenarioFigure(), (route) =>
    routes.push(route),
  )
  link?.onOpen()

  expect(link?.href).toBe('/specifications/checkout/scenarios/pay')
  expect(routes).toEqual([
    { kind: 'scenario', specificationId: 'checkout', scenarioId: 'pay' },
  ])
  expect(
    suiteHealthScenarioLink(
      project,
      scenarioFigure({ scenarioId: 'removed' }),
      () => {},
    ),
  ).toBeUndefined()
})
