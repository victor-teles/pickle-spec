import { readSpecificationDocument } from '@pickle-spec/spec'
import { expect, test } from 'vitest'
import {
  defaultSpecificationPath,
  specificationSlug,
  specificationTemplates,
} from '../../../src/features/documents/specification-templates'
import { gherkinDiagnostics } from '../../../src/features/documents/gherkin-diagnostics'

test('every template parses as an active Specification', () => {
  for (const template of specificationTemplates) {
    const document = readSpecificationDocument({
      uri: 'features/new.feature',
      source: template.source('New flow'),
    })
    expect(document.specification.name).toBe('New flow')
    expect(document.specification.tags).toContain('@pickle:state:active')
  }
})

test('runnable templates end their Scenario with an outcome', () => {
  for (const template of specificationTemplates) {
    if (template.id === 'blank') continue
    const document = readSpecificationDocument({
      uri: 'features/new.feature',
      source: template.source('New flow'),
    })
    const scenario = document.specification.children.find(
      (child) => child.kind === 'scenario',
    )
    if (scenario?.kind !== 'scenario') throw new Error('Expected a Scenario')
    expect(scenario.steps.at(-1)?.keyword.trim()).toBe('Then')
  }
})

test('suggests a path beside existing Specifications', () => {
  expect(specificationSlug('Café checkout — Guest!')).toBe(
    'cafe-checkout-guest',
  )
  expect(defaultSpecificationPath([], 'Home page')).toBe(
    'features/home-page.feature',
  )
  expect(defaultSpecificationPath(['specs/web/login.feature'], 'Sign up')).toBe(
    'specs/web/sign-up.feature',
  )
})

test('locates Gherkin parser errors for editor markers', () => {
  let failure: unknown
  try {
    readSpecificationDocument({
      uri: 'features/broken.feature',
      source: 'Feature: A\n  Scenario: B\n    Given a\n  bogus line\n',
    })
  } catch (error) {
    failure = error
  }
  expect(gherkinDiagnostics(failure)).toEqual([
    expect.objectContaining({ line: 4, column: 3 }),
  ])
  expect(gherkinDiagnostics(new Error('no location'))).toBeUndefined()
})
