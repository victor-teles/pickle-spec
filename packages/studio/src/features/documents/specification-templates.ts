export type SpecificationTemplate = {
  id: 'blank' | 'page-check' | 'sign-in-check'
  label: string
  description: string
  source: (name: string) => string
}

// Templates match the Feature shape `pickle init` writes: an active
// Specification whose Scenarios end in an observable outcome.
export const specificationTemplates: readonly SpecificationTemplate[] = [
  {
    id: 'page-check',
    label: 'Page check',
    description: 'Open a page and assert that expected text is visible.',
    source: (name) => `@pickle:state:active
Feature: ${name}

  Scenario: Visitor sees the page
    Given I am on the home page
    Then "Replace with text you expect to see" should be visible
`,
  },
  {
    id: 'sign-in-check',
    label: 'Sign-in check',
    description:
      'Sign in with credentials from environment variables and assert the signed-in state.',
    source: (name) => `@pickle:state:active
Feature: ${name}

  Scenario: Registered user signs in
    Given I am on the sign-in page
    When I sign in with the email in PICKLE_TEST_EMAIL and the password in PICKLE_TEST_PASSWORD
    Then I should see that I am signed in
`,
  },
  {
    id: 'blank',
    label: 'Blank',
    description: 'One Scenario to fill in. Add an outcome before you run it.',
    source: (name) => `@pickle:state:active
Feature: ${name}

  Scenario: Describe the behavior
    # Add Given, When, and Then steps. End with an observable outcome.
`,
  },
]

export function specificationSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replaceAll(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
  return slug || 'new-specification'
}

/** A path beside existing Specifications, or under `features/` in an empty project. */
export function defaultSpecificationPath(
  existingUris: readonly string[],
  name: string,
): string {
  const first = existingUris[0]
  const separator = first?.lastIndexOf('/') ?? -1
  const directory =
    first && separator > 0 ? first.slice(0, separator) : 'features'
  return `${directory}/${specificationSlug(name)}.feature`
}
