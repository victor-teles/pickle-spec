import { expect, test } from 'vitest'
import {
  specificationResultCells,
  worstScenarioState,
} from '../../../src/features/specifications/specification-result-cells'
import type {
  StudioLatestResults,
  StudioSpecification,
} from '../../../src/server/contracts'

const specification: StudioSpecification = {
  id: 'checkout',
  name: 'Checkout',
  uri: 'features/checkout.feature',
  scenarios: [
    { id: 'pay', name: 'Pay' },
    { id: 'review', name: 'Review' },
  ],
}

const latest: StudioLatestResults = {
  scannedRuns: 2,
  truncated: false,
  results: [
    {
      specificationUri: 'features/checkout.feature',
      scenarioId: 'pay',
      scenarioName: 'Pay',
      profileId: 'chrome',
      state: 'failed',
      runId: 'run-2',
      attempt: 2,
    },
    {
      specificationUri: 'features/other.feature',
      scenarioId: 'pay',
      scenarioName: 'Pay elsewhere',
      profileId: 'chrome',
      state: 'passed',
      runId: 'run-1',
      attempt: 1,
    },
    {
      specificationUri: 'features/checkout.feature',
      scenarioId: 'removed',
      scenarioName: 'Removed Scenario',
      profileId: 'chrome',
      state: 'passed',
      runId: 'run-1',
      attempt: 1,
    },
  ],
}

test('keeps stored results for this Specification with inspection locations', () => {
  expect(specificationResultCells({ specification, latest })).toEqual([
    {
      scenarioId: 'pay',
      scenarioName: 'Pay',
      profileId: 'chrome',
      state: 'failed',
      location: {
        runId: 'run-2',
        specificationUri: 'features/checkout.feature',
        scenarioId: 'pay',
        profileId: 'chrome',
        attempt: 2,
      },
    },
  ])
})

test('lets the live run replace a stored result for the same Scenario and profile', () => {
  const cells = specificationResultCells({
    specification,
    latest,
    live: [
      {
        scenarioId: 'pay',
        scenarioName: 'Pay',
        profileId: 'chrome',
        state: 'running',
      },
    ],
  })
  expect(cells.map((cell) => [cell.scenarioId, cell.state])).toEqual([
    ['pay', 'running'],
  ])
})

test('reports no result for Scenarios without history', () => {
  const cells = specificationResultCells({ specification })
  expect(cells).toEqual([])
  expect(worstScenarioState(cells, 'review')).toBeUndefined()
})

test('ranks failures above passes across profiles', () => {
  const cells = specificationResultCells({
    specification,
    live: [
      {
        scenarioId: 'pay',
        scenarioName: 'Pay',
        profileId: 'a',
        state: 'passed',
      },
      {
        scenarioId: 'pay',
        scenarioName: 'Pay',
        profileId: 'b',
        state: 'failed',
      },
    ],
  })
  expect(worstScenarioState(cells, 'pay')).toBe('failed')
})
