import { describe, expect, test } from 'vitest'
import {
  parseSpecification,
  type Specification,
  selectScenarios,
  sessionOf,
  sessionWarnings,
  validateSessionsAndSecrets,
  withRequiredSetups,
} from '../../../index'

const setupSource = `@pickle:state:active
Feature: Sign in

  @pickle:setup:admin
  Scenario: Sign in as the administrator
    Given I am on "/login"
    When I enter "admin@example.test" into the email field
    And I enter <secret:ADMIN_PASSWORD> into the password field
    Then the dashboard heading is visible
`

const dependentsSource = `@pickle:state:active @pickle:session:admin
Feature: Orders

  Scenario: Administrator sees the orders list
    Given I am on "/orders"
    Then the orders table is visible

  Scenario: Administrator sees the invoices list
    Given I am on "/invoices"
    Then the invoices table is visible

  @ignore
  Scenario: Administrator sees a disabled list
    Given I am on "/disabled"
    Then the list is visible
`

const plainSource = `Feature: Public
  Scenario: Visitor sees the home page
    Given I am on "/"
    Then the home page is visible

  Scenario: Visitor sees pricing
    Given I am on "/pricing"
    Then pricing is visible
`

function parse(uri: string, source: string): Specification {
  return parseSpecification({ uri, source })
}

function project(): Specification[] {
  return [
    parse('features/a-setup.feature', setupSource),
    parse('features/b-orders.feature', dependentsSource),
    parse('features/c-public.feature', plainSource),
  ]
}

describe('session tags', () => {
  test('reads setup and dependent roles with Gherkin tag inheritance', () => {
    const [setup, orders] = project()
    expect(setup?.scenarios[0]?.session).toEqual({
      role: 'setup',
      name: 'admin',
    })
    expect(orders?.scenarios.map((scenario) => scenario.session)).toEqual([
      { role: 'dependent', name: 'admin' },
      { role: 'dependent', name: 'admin' },
      { role: 'dependent', name: 'admin' },
    ])
  })

  test('inherits session tags from Rule and Examples', () => {
    const specification = parse(
      'features/rule.feature',
      `Feature: Rules
  Scenario Outline: Reader opens <page>
    Given the <page> exists
    Then <page> is listed

    @pickle:session:reader
    Examples:
      | page |
      | news |

  @pickle:session:editor
  Rule: Editors
    Scenario: Editor opens drafts
      Given the drafts list exists
      Then drafts are listed
`,
    )
    expect(specification.scenarios.map((scenario) => scenario.session)).toEqual(
      [
        { role: 'dependent', name: 'reader' },
        { role: 'dependent', name: 'editor' },
      ],
    )
  })

  test('rejects malformed, chained, and conflicting session tags', () => {
    expect(sessionOf(['@pickle:session:bad name'])).toEqual({
      error: expect.stringContaining('malformed session name'),
    })
    expect(sessionOf(['@pickle:setup:a', '@pickle:session:b'])).toEqual({
      error: expect.stringContaining('cannot depend on another session'),
    })
    expect(sessionOf(['@pickle:session:a', '@pickle:session:b'])).toEqual({
      error: expect.stringContaining('more than one session'),
    })
    expect(sessionOf(['@pickle:setup:a', '@pickle:setup:a'])).toEqual({
      role: 'setup',
      name: 'a',
    })
    expect(sessionOf(['@smoke'])).toBeUndefined()
  })
})

describe('secret handles', () => {
  test('collects handle names from step text, data tables, and doc strings', () => {
    const specification = parse(
      'features/handles.feature',
      `Feature: Handles
  Scenario: Sign up
    Given the form is open
    When I enter <secret:API_TOKEN> into the token field
    And I fill the form:
      | password | <secret:USER_PASSWORD> |
    And I paste the key:
      """
      <secret:PRIVATE_KEY>
      """
    Then the form is saved
`,
    )
    expect(specification.scenarios[0]?.secretNames).toEqual([
      'API_TOKEN',
      'USER_PASSWORD',
      'PRIVATE_KEY',
    ])
    expect(
      validateSessionsAndSecrets([specification], {
        declaredSecrets: ['API_TOKEN', 'USER_PASSWORD', 'PRIVATE_KEY'],
      }),
    ).toEqual([])
  })

  test('keeps a handle literal in an Outline and still substitutes columns', () => {
    const specification = parse(
      'features/outline.feature',
      `Feature: Outline
  Scenario Outline: Sign in as <user>
    When I enter <user> and <secret:SHARED_PASSWORD>
    And I enter <password> into the confirmation field
    Then the dashboard is visible

    Examples:
      | user  | password |
      | alice | p1       |
`,
    )
    const scenario = specification.scenarios[0]
    expect(scenario?.steps[0]?.text).toBe(
      'I enter alice and <secret:SHARED_PASSWORD>',
    )
    expect(scenario?.steps[1]?.text).toBe(
      'I enter p1 into the confirmation field',
    )
    expect(scenario?.secretNames).toEqual(['SHARED_PASSWORD'])
    expect(
      validateSessionsAndSecrets([specification], {
        declaredSecrets: ['SHARED_PASSWORD'],
      }),
    ).toEqual([])
  })

  test('rejects handles in outcome and navigation steps, names, Examples, and undeclared names', () => {
    const specification = parse(
      'features/invalid.feature',
      `Feature: Invalid <secret:FEATURE_NAME>
  Scenario: Bad placements
    Given I am on "/reset/<secret:TOKEN>"
    When I enter <secret:bad-name> into the field
    And I enter <secret:UNDECLARED> into the field
    And I send a GET request to "/api?key=<secret:TOKEN>"
    And the request header "Authorization" is "Bearer <secret:TOKEN>"
    Then the page shows <secret:TOKEN>

  Scenario Outline: Bad Examples
    When I enter <secret:TOKEN> and <value>
    Then it works

    Examples:
      | secret:TOKEN | value          |
      | literal      | <secret:TOKEN> |
`,
    )
    const errors = validateSessionsAndSecrets([specification], {
      declaredSecrets: ['TOKEN', 'FEATURE_NAME'],
    })
    const joined = errors.join('\n')
    expect(joined).toContain('Feature "Invalid <secret:FEATURE_NAME>"')
    expect(joined).toContain('<secret:TOKEN> is used in a navigation step')
    expect(joined).toContain('"<secret:bad-name>" is malformed')
    expect(joined).toContain('<secret:TOKEN> is used in a request URL')
    expect(joined).not.toContain('invalid.feature:7')
    expect(joined).toContain('<secret:UNDECLARED> is not declared')
    expect(joined).toContain('<secret:TOKEN> is used in an outcome step')
    expect(joined).toContain('Examples header "secret:TOKEN"')
    expect(joined).toContain('secret handle in an Examples cell')
    expect(joined).toContain('features/invalid.feature:3')
    for (const error of errors) expect(error).toMatch(/pickle check again\.$/)
  })
})

describe('validateSessionsAndSecrets', () => {
  test('accepts one setup with dependents', () => {
    expect(
      validateSessionsAndSecrets(project(), {
        declaredSecrets: ['ADMIN_PASSWORD'],
      }),
    ).toEqual([])
  })

  test('reports a session without a setup and a session with two setups', () => {
    const missing = validateSessionsAndSecrets([
      parse('features/b-orders.feature', dependentsSource),
    ])
    expect(missing).toEqual([
      expect.stringContaining(
        'Session "admin" is reused by features/b-orders.feature but no Scenario is tagged @pickle:setup:admin',
      ),
    ])
    const duplicate = validateSessionsAndSecrets([
      parse('features/a-setup.feature', setupSource),
      parse('features/a-setup-copy.feature', setupSource),
      parse('features/b-orders.feature', dependentsSource),
    ])
    expect(duplicate.join('\n')).toContain(
      'Session "admin" has more than one setup Scenario',
    )
  })

  test('rejects a Feature-level setup tag on several Scenarios and Outline setups', () => {
    const errors = validateSessionsAndSecrets([
      parse(
        'features/feature-setup.feature',
        `@pickle:setup:many
Feature: Many
  Scenario: One
    Given a
  Scenario: Two
    Given b
`,
      ),
      parse(
        'features/outline-setup.feature',
        `Feature: Outline setup
  @pickle:setup:rows
  Scenario Outline: Sign in as <user>
    Given <user> signs in

    Examples:
      | user |
      | a    |
`,
      ),
    ])
    const joined = errors.join('\n')
    expect(joined).toContain('Session "many" has more than one setup Scenario')
    expect(joined).toContain('is a Scenario Outline tagged @pickle:setup:rows')
  })

  test('warns when an ignored setup still has dependents', () => {
    const specifications = [
      parse(
        'features/a-setup.feature',
        setupSource.replace(
          '@pickle:setup:admin',
          '@ignore @pickle:setup:admin',
        ),
      ),
      parse('features/b-orders.feature', dependentsSource),
    ]
    expect(sessionWarnings(specifications)).toEqual([
      expect.stringContaining(
        'Setup Scenario "Sign in as the administrator" for session "admin" is tagged @ignore; 2 Scenario(s)',
      ),
    ])
  })
})

function names(selections: ReturnType<typeof selectScenarios>): string[] {
  return selections.map(({ scenario }) => scenario.name)
}

function setupShardOptions(index: number) {
  return {
    scenarioName: 'administrator',
    tagExpression: '@pickle:setup:admin',
    shard: { index, total: 2 },
  }
}

describe('withRequiredSetups', () => {
  test('adds the setup for a dependent selected alone, ignoring filters', () => {
    const all = project()
    const selected = selectScenarios(all, {
      scenarioName: 'orders list',
    })
    expect(names(withRequiredSetups(selected, all))).toEqual([
      'Sign in as the administrator',
      'Administrator sees the orders list',
    ])
  })

  test('places setups before dependents and does not duplicate them', () => {
    const all = project()
    const selected = selectScenarios(all).toReversed()
    const ordered = names(withRequiredSetups(selected, all))
    expect(ordered[0]).toBe('Sign in as the administrator')
    expect(
      ordered.filter((name) => name === 'Sign in as the administrator'),
    ).toHaveLength(1)
  })

  test('adds no setup for an ignored dependent', () => {
    const all = project()
    const selected = selectScenarios(all, { scenarioName: 'disabled list' })
    expect(names(withRequiredSetups(selected, all))).toEqual([
      'Administrator sees a disabled list',
    ])
  })

  test('excludes setups from shard distribution', () => {
    const all = project()
    const shards = [1, 2, 3].map((index) =>
      names(
        withRequiredSetups(
          selectScenarios(all, { shard: { index, total: 3 } }),
          all,
        ),
      ),
    )
    const counted = shards
      .flat()
      .filter((name) => name !== 'Sign in as the administrator')
    // `@ignore` Scenarios go to shard 1 so merged shards match an unsharded run.
    expect(counted.toSorted()).toEqual(
      [
        'Administrator sees a disabled list',
        'Administrator sees the invoices list',
        'Administrator sees the orders list',
        'Visitor sees pricing',
        'Visitor sees the home page',
      ].toSorted(),
    )
    for (const shard of shards) {
      const hasDependent = shard.some(
        (name) =>
          name.startsWith('Administrator') &&
          name !== 'Administrator sees a disabled list',
      )
      expect(shard.includes('Sign in as the administrator')).toBe(
        hasDependent || shard === shards[0],
      )
    }
  })

  test('runs an explicitly selected setup without dependents only in shard 1', () => {
    const all = project()
    expect(
      names(
        withRequiredSetups(selectScenarios(all, setupShardOptions(1)), all),
      ),
    ).toEqual(['Sign in as the administrator'])
    expect(
      names(
        withRequiredSetups(selectScenarios(all, setupShardOptions(2)), all),
      ),
    ).toEqual([])
  })
})
