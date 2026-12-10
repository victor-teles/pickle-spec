import { describe, expect, test } from 'vitest'
import {
  resolveScenarioId,
  type Scenario,
  type ScenarioSelection,
  type Specification,
  type SpecificationState,
  selectScenarios,
  validateSelectionOptions,
} from '../../../index'

function createScenario(name: string, tags: string[] = []): Scenario {
  return { name, tags, steps: [] }
}

function createSpecification(
  uri: string,
  scenarios: Scenario[],
  state?: SpecificationState,
): Specification {
  const specification: Specification = {
    name: uri,
    source: { uri, language: 'en' },
    tags: [],
    scenarios,
  }
  if (state) specification.state = state
  return specification
}

function selectionKey({ specification, scenario }: ScenarioSelection) {
  return `${specification.source.uri}#${scenario.name}`
}

describe('selectScenarios', () => {
  test('filters by tag expression and name before applying a stable shard', () => {
    const specifications = [
      createSpecification('features/b.feature', [
        createScenario('Checkout as a guest', ['@smoke']),
        createScenario('Checkout as a member', ['@smoke', '@slow']),
      ]),
      createSpecification('features/a.feature', [
        createScenario('Checkout with a voucher', ['@smoke']),
        createScenario('View the catalogue', ['@smoke']),
      ]),
    ]

    const selected = selectScenarios(specifications, {
      scenarioName: 'checkout',
      tagExpression: '@smoke and not @slow',
      shard: { index: 1, total: 2 },
    })

    expect(
      selected.map(({ specification, scenario }) => [
        specification.source.uri,
        scenario.name,
      ]),
    ).toEqual([['features/a.feature', 'Checkout with a voucher']])
  })

  test('rejects invalid shard coordinates', () => {
    expect(() =>
      selectScenarios([], { shard: { index: 2, total: 1 } }),
    ).toThrow(
      'selection.shard.index must be less than or equal to selection.shard.total',
    )
  })

  test('rejects unsupported characters in tag expressions', () => {
    expect(() =>
      validateSelectionOptions({ tagExpression: '@smoke !' }),
    ).toThrow('Unexpected character "!" in tag expression')
    expect(() =>
      validateSelectionOptions({ tagExpression: '@smoke,' }),
    ).toThrow('Unexpected character "," in tag expression')
  })

  test('balances shards by historical duration when timing data exists', () => {
    const specifications = [
      createSpecification('features/a.feature', [
        createScenario('Fast checkout', ['@pickle:id:scn-fast']),
        createScenario('Slow checkout', ['@pickle:id:scn-slow']),
      ]),
      createSpecification('features/b.feature', [
        createScenario('Medium checkout', ['@pickle:id:scn-medium']),
        createScenario('Another slow checkout', ['@pickle:id:scn-slow-2']),
      ]),
    ]

    const shardOne = selectScenarios(
      specifications,
      { shard: { index: 1, total: 2 } },
      {
        historicalDurations: {
          'scn-fast': 100,
          'scn-slow': 900,
          'scn-medium': 400,
          'scn-slow-2': 850,
        },
      },
    )
    const shardTwo = selectScenarios(
      specifications,
      { shard: { index: 2, total: 2 } },
      {
        historicalDurations: {
          'scn-fast': 100,
          'scn-slow': 900,
          'scn-medium': 400,
          'scn-slow-2': 850,
        },
      },
    )

    expect(shardOne.map(({ scenario }) => scenario.name).toSorted()).toEqual([
      'Fast checkout',
      'Slow checkout',
    ])
    expect(shardTwo.map(({ scenario }) => scenario.name).toSorted()).toEqual([
      'Another slow checkout',
      'Medium checkout',
    ])
  })

  test('uses deterministic scenario counts when no historical durations match', () => {
    const specifications = [
      createSpecification('features/a.feature', [
        createScenario('First runnable'),
        createScenario('Second runnable'),
      ]),
    ]

    const selected = selectScenarios(
      specifications,
      { shard: { index: 1, total: 2 } },
      { historicalDurations: { 'other-scenario': 500 } },
    )

    expect(selected.map(({ scenario }) => scenario.name)).toEqual([
      'First runnable',
    ])
  })

  test('records ignored Scenarios in shard 1 without counting them as shard positions', () => {
    const specifications = [
      createSpecification('features/search.feature', [
        createScenario('Ignored', ['@ignore']),
        createScenario('First runnable'),
        createScenario('Second runnable'),
      ]),
    ]
    const names = (index: number) =>
      selectScenarios(specifications, { shard: { index, total: 2 } }).map(
        ({ scenario }) => scenario.name,
      )

    expect(names(1)).toEqual(['Ignored', 'First runnable'])
    expect(names(2)).toEqual(['Second runnable'])
  })

  test.each([
    { label: 'by count', historicalDurations: undefined },
    {
      label: 'by duration',
      historicalDurations: {
        [resolveScenarioId(
          'features/a.feature',
          'features/a.feature',
          'A1',
          [],
        )]: 900,
        [resolveScenarioId(
          'features/b.feature',
          'features/b.feature',
          'B3',
          [],
        )]: 400,
        [resolveScenarioId(
          'features/c.feature',
          'features/c.feature',
          'C1',
          [],
        )]: 100,
      },
    },
  ])(
    'the union of all shards equals the unsharded selection with no duplicates ($label)',
    ({ historicalDurations }) => {
      const specifications = [
        createSpecification('features/a.feature', [
          createScenario('A1'),
          createScenario('A ignored', ['@ignore']),
          createScenario('A2'),
        ]),
        createSpecification('features/b.feature', [
          createScenario('B1'),
          createScenario('B2', ['@ignore']),
          createScenario('B3'),
        ]),
        createSpecification('features/c.feature', [createScenario('C1')]),
      ]
      const unsharded = selectScenarios(specifications).map(selectionKey)
      const sharded = [1, 2, 3].flatMap((index) =>
        selectScenarios(
          specifications,
          { shard: { index, total: 3 } },
          { historicalDurations },
        ).map(selectionKey),
      )

      expect(new Set(sharded).size).toBe(sharded.length)
      expect(sharded.toSorted()).toEqual(unsharded.toSorted())
    },
  )

  test('selects Scenarios by path, tag, state, and name query', () => {
    const specifications = [
      createSpecification(
        'features/checkout/guest.feature',
        [createScenario('Checkout as a guest', ['@smoke'])],
        'active',
      ),
      createSpecification(
        'features/checkout/member.feature',
        [createScenario('Checkout as a member', ['@smoke'])],
        'draft',
      ),
      createSpecification(
        'features/search.feature',
        [createScenario('Find a product', ['@smoke'])],
        'active',
      ),
      createSpecification(
        'features/legacy.feature',
        [createScenario('Deprecated checkout', ['@smoke'])],
        'deprecated',
      ),
    ]

    const selected = selectScenarios(specifications, {
      paths: ['features/checkout/**'],
      tagExpression: '@smoke',
      states: ['active', 'draft'],
      scenarioName: 'checkout',
    })

    expect(
      selected.map(({ specification, scenario }) => [
        specification.source.uri,
        specification.state,
        scenario.name,
      ]),
    ).toEqual([
      ['features/checkout/guest.feature', 'active', 'Checkout as a guest'],
      ['features/checkout/member.feature', 'draft', 'Checkout as a member'],
    ])
  })

  test('runs active Specifications by default and keeps draft and deprecated outside normal selection', () => {
    const selected = selectScenarios([
      createSpecification(
        'features/active.feature',
        [createScenario('Active checkout')],
        'active',
      ),
      createSpecification('features/untagged.feature', [
        createScenario('Untagged checkout'),
      ]),
      createSpecification(
        'features/draft.feature',
        [createScenario('Draft checkout')],
        'draft',
      ),
      createSpecification(
        'features/deprecated.feature',
        [createScenario('Deprecated checkout')],
        'deprecated',
      ),
    ])

    expect(selected.map(({ scenario }) => scenario.name)).toEqual([
      'Active checkout',
      'Untagged checkout',
    ])
  })

  test('includes draft or deprecated Specifications only when a state query selects them', () => {
    const specifications = [
      createSpecification(
        'features/draft.feature',
        [createScenario('Draft')],
        'draft',
      ),
      createSpecification(
        'features/deprecated.feature',
        [createScenario('Deprecated')],
        'deprecated',
      ),
    ]

    expect(
      selectScenarios(specifications, { states: ['draft'] }).map(
        ({ scenario }) => scenario.name,
      ),
    ).toEqual(['Draft'])
    expect(
      selectScenarios(specifications, { states: ['deprecated'] }).map(
        ({ scenario }) => scenario.name,
      ),
    ).toEqual(['Deprecated'])
  })

  test('rejects unsupported selection path and state queries', () => {
    expect(() => validateSelectionOptions({ paths: '' })).toThrow(
      'selection.paths must contain at least one path',
    )
    expect(() => validateSelectionOptions({ paths: [''] })).toThrow(
      'selection.paths must not contain an empty path',
    )
    expect(() => validateSelectionOptions({ states: [] })).toThrow(
      'selection.states must contain at least one Specification state',
    )
    expect(() => validateSelectionOptions({ states: ['published'] })).toThrow(
      'selection.states must be draft, active, or deprecated',
    )
  })
})
