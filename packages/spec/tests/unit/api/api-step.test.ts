import { describe, expect, test } from 'vitest'
import {
  apiSchemaPath,
  apiStepOf,
  isApiOnlyScenario,
  isApiStep,
  parseApiJsonPath,
} from '../../../src/api/api-step'
import type { ScenarioStep } from '../../../src/parsing/specification'

function step(
  text: string,
  type: ScenarioStep['type'],
  argument?: ScenarioStep['argument'],
): ScenarioStep {
  return { keyword: 'And ', text, type, argument }
}

const when = (text: string, argument?: ScenarioStep['argument']) =>
  step(text, 'action', argument)
const then = (text: string, argument?: ScenarioStep['argument']) =>
  step(text, 'outcome', argument)

describe('apiStepOf', () => {
  test('recognizes requests with any supported method and an optional body', () => {
    expect(apiStepOf(when('I send a GET request to "/api/items"'))).toEqual({
      kind: 'api',
      api: { kind: 'request', method: 'GET', url: '/api/items' },
    })
    expect(
      apiStepOf(
        when('i send a post request to "https://api.test/items".', {
          docString: '{ "name": "Pickle" }',
        }),
      ),
    ).toEqual({
      kind: 'api',
      api: {
        kind: 'request',
        method: 'POST',
        url: 'https://api.test/items',
        body: '{ "name": "Pickle" }',
      },
    })
    expect(
      apiStepOf(step('I send an OPTIONS request to "/x"', 'context')),
    ).toMatchObject({ kind: 'api', api: { method: 'OPTIONS' } })
  })

  test('recognizes request headers that may hold secret handles', () => {
    expect(
      apiStepOf(
        step(
          'the request header "Authorization" is "Bearer <secret:API_TOKEN>"',
          'context',
        ),
      ),
    ).toEqual({
      kind: 'api',
      api: {
        kind: 'header',
        name: 'Authorization',
        value: 'Bearer <secret:API_TOKEN>',
      },
    })
  })

  test('recognizes every response check', () => {
    expect(apiStepOf(then('the response status is 200'))).toEqual({
      kind: 'api',
      api: { kind: 'status', status: 200, statusClass: false },
    })
    expect(apiStepOf(then('The response status is 2XX.'))).toEqual({
      kind: 'api',
      api: { kind: 'status', status: 2, statusClass: true },
    })
    expect(
      apiStepOf(then('the response body matches the "item-list" schema')),
    ).toEqual({ kind: 'api', api: { kind: 'schema', name: 'item-list' } })
    expect(
      apiStepOf(then('the response JSON at "items[0].name" is "Pickle"')),
    ).toEqual({
      kind: 'api',
      api: {
        kind: 'json',
        path: ['items', 0, 'name'],
        pathText: 'items[0].name',
        expected: 'Pickle',
      },
    })
    expect(
      apiStepOf(then('the response JSON at "count" is 3.5.')),
    ).toMatchObject({ api: { expected: 3.5 } })
    expect(
      apiStepOf(then('the response JSON at "done" is true')),
    ).toMatchObject({ api: { expected: true } })
    expect(
      apiStepOf(then('the response JSON at "next" is null')),
    ).toMatchObject({ api: { expected: null } })
    expect(apiStepOf(then('the response body contains "Pickle"'))).toEqual({
      kind: 'api',
      api: { kind: 'body-contains', text: 'Pickle' },
    })
  })

  test('returns undefined for other steps', () => {
    expect(apiStepOf(when('I open the cart'))).toBeUndefined()
    expect(
      apiStepOf(then('the page matches the "x" screenshot')),
    ).toBeUndefined()
    expect(isApiStep(when('I am on "/login"'))).toBe(false)
  })

  test.each([
    [when('the response status is 200'), 'must be outcome (Then) steps'],
    [then('I send a GET request to "/x"'), 'context (Given) or action (When)'],
    [when('I send a FETCH request to "/x"'), 'is not supported'],
    [when('I send a GET request to ""'), 'needs a URL'],
    [
      when('I send a GET request to "/x?token=<secret:API_TOKEN>"'),
      'cannot appear in request URLs',
    ],
    [
      when('I send a GET request to "/x"', { dataTable: [['a', 'b']] }),
      'doc string',
    ],
    [step('the request header "Bad Name" is "x"', 'context'), 'is not valid'],
    [
      when('I send a GET request to "/x"', { docString: '{}' }),
      'cannot have a body',
    ],
    [then('the response status is 99'), 'must be a code'],
    [then('the response status is 6xx'), 'must be a code'],
    [then('the response body matches the "../x" schema'), 'Schema name'],
    [then('the response JSON at "items..name" is 1'), 'is not valid'],
    [then('the response JSON at "a" is Pickle'), 'must be a quoted string'],
    [then('the response JSON at "a" is {"b":1}'), 'must be a quoted string'],
    [
      then('the response body contains "<secret:API_TOKEN>"'),
      'cannot use secret handles',
    ],
    [
      then('the response status is 200', { docString: 'x' }),
      'take no data table or doc string',
    ],
  ])('refuses an invalid step: %o', (input, message) => {
    const parsed = apiStepOf(input)
    expect(parsed?.kind).toBe('invalid')
    expect(parsed?.kind === 'invalid' ? parsed.message : '').toContain(message)
  })
})

describe('parseApiJsonPath', () => {
  test('parses names and indexes', () => {
    expect(parseApiJsonPath('a')).toEqual(['a'])
    expect(parseApiJsonPath('[0]')).toEqual([0])
    expect(parseApiJsonPath('a.b[2][3].c-d')).toEqual(['a', 'b', 2, 3, 'c-d'])
    expect(parseApiJsonPath('')).toBeUndefined()
    expect(parseApiJsonPath('.a')).toBeUndefined()
    expect(parseApiJsonPath('a.')).toBeUndefined()
    expect(parseApiJsonPath('a[x]')).toBeUndefined()
  })
})

describe('isApiOnlyScenario and apiSchemaPath', () => {
  test('requires every step to be an API step', () => {
    expect(
      isApiOnlyScenario({
        steps: [
          when('I send a GET request to "/x"'),
          then('the response status is 200'),
        ],
      }),
    ).toBe(true)
    expect(
      isApiOnlyScenario({
        steps: [when('I send a GET request to "/x"'), then('I see the cart')],
      }),
    ).toBe(false)
    expect(isApiOnlyScenario({ steps: [] })).toBe(false)
  })

  test('places schemas in a schemas folder beside the Specification', () => {
    expect(apiSchemaPath('features/api/items.feature', 'item-list')).toBe(
      'features/api/schemas/item-list.schema.json',
    )
    expect(apiSchemaPath('items.feature', 'a')).toBe('schemas/a.schema.json')
  })
})
