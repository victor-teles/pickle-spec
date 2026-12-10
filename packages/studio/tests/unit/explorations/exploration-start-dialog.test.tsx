import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { Dialog } from '../../../src/components/ui/dialog'
import {
  ExplorationStartFields,
  type ExplorationStartFieldsProps,
} from '../../../src/features/explorations/exploration-start-dialog'
import {
  explorationProfileChoices,
  explorationStartRequest,
  initialExplorationForm,
  isLocalBaseUrl,
} from '../../../src/features/explorations/exploration-start-model'

const choices = explorationProfileChoices({
  webProfiles: [
    {
      id: 'web',
      baseUrl: 'http://127.0.0.1:4000',
      effectiveModelName: 'anthropic/claude-sonnet-4-6',
      credentialVariables: [],
    },
    {
      id: 'staging',
      baseUrl: 'https://staging.example.com',
      effectiveModelName: 'anthropic/claude-sonnet-4-6',
      credentialVariables: [],
    },
  ],
})

function render(overrides: Partial<ExplorationStartFieldsProps> = {}) {
  const props: ExplorationStartFieldsProps = {
    choices,
    form: { ...initialExplorationForm(choices), maxSteps: '12' },
    confirmed: false,
    pending: false,
    runsBlocked: false,
    onChange() {},
    onConfirmedChange() {},
    onCancel() {},
    onStart() {},
    ...overrides,
  }
  return renderToStaticMarkup(
    <Dialog open>
      <ExplorationStartFields {...props} />
    </Dialog>,
  )
}

/** Whether the Start exploration button renders with the disabled attribute. */
function startDisabled(markup: string): boolean {
  const button = markup.match(/<button[^>]*type="submit"[^>]*>/)?.[0]
  if (!button) throw new Error('The Start exploration button is missing')
  return /\sdisabled=""/.test(button)
}

describe('Explore dialog', () => {
  test('states the model-call budget and keeps Start disabled until confirmed', () => {
    const markup = render()
    expect(markup).toContain('Explore the application')
    expect(markup).toContain('This exploration calls the model up to')
    expect(markup).toContain('24')
    expect(markup).toContain('at most two calls for each of')
    expect(markup).toContain(
      'I understand this calls the model up to 24 times.',
    )
    expect(markup).toContain('Start exploration')
    expect(startDisabled(markup)).toBe(true)

    expect(startDisabled(render({ confirmed: true }))).toBe(false)
  })

  test('keeps Start disabled while a run is active or the form is invalid', () => {
    const busy = render({ confirmed: true, runsBlocked: true })
    expect(startDisabled(busy)).toBe(true)
    expect(busy).toContain('A Test run is in progress')

    const invalid = render({
      confirmed: true,
      form: { ...initialExplorationForm(choices), maxSteps: '0' },
    })
    expect(startDisabled(invalid)).toBe(true)
    expect(invalid).toContain('Max steps must be a whole number from 1 to 100')
  })

  test('builds a request only after confirmation, and never for a remote profile', () => {
    const form = {
      ...initialExplorationForm(choices),
      goal: ' Buy a notebook ',
      maxSteps: '5',
      timeoutMinutes: '2',
      changedSince: 'main',
    }
    expect(explorationStartRequest(form, choices, false)).toEqual({
      kind: 'unconfirmed',
    })
    expect(explorationStartRequest(form, choices, true)).toEqual({
      kind: 'ready',
      request: {
        confirm: true,
        goal: 'Buy a notebook',
        profile: 'web',
        maxSteps: 5,
        timeoutMs: 120_000,
        changedSince: 'main',
      },
    })
    const remote = explorationStartRequest(
      { ...form, profile: 'staging' },
      choices,
      true,
    )
    expect(remote.kind).toBe('invalid')
    expect(remote.kind === 'invalid' && remote.message).toContain(
      'not a local address',
    )
  })

  test('prefers a local profile and recognizes loopback addresses', () => {
    expect(initialExplorationForm(choices.toReversed()).profile).toBe('web')
    for (const url of [
      'http://localhost:3000',
      'http://shop.localhost',
      'http://127.0.0.1',
      'http://127.4.5.6:80',
      'http://[::1]:3000',
    ]) {
      expect(isLocalBaseUrl(url)).toBe(true)
    }
    for (const url of [
      'https://example.com',
      'http://10.0.0.1',
      'http://127.0.0.1.example.com',
      'not a url',
    ]) {
      expect(isLocalBaseUrl(url)).toBe(false)
    }
  })
})
