import type { ExplorationRecord } from '@pickle-spec/runner'
import { expect, test } from 'vitest'
import type { PickleConfig } from '../../../src/configuration/config'
import {
  createExplorationRedactor,
  sessionStateValues,
} from '../../../src/explore/exploration-redaction'
import { resolveExplorationTarget } from '../../../src/explore/exploration-target'

// Canary values, not real credentials.
const secretCanary = 'canary-secret-value-7f3a'
const credentialCanary = 'canary-model-key-91bd'
const cookieCanary = 'canary-session-cookie-c0de'

function record(text: string): ExplorationRecord {
  return {
    version: 1,
    goal: `Sign in with ${text}`,
    baseUrl: 'http://127.0.0.1:4000',
    stopReason: 'agent-done',
    maxSteps: 20,
    timeoutMs: 300_000,
    findings: [
      {
        id: 'f1',
        title: `The token ${text} is shown on the page`,
        severity: 'critical',
        expected: 'The token is hidden',
        actual: `The page shows "${text}"`,
        stepsToReproduce: [`Type ${text} into the password field`],
        stepIndex: 1,
      },
    ],
  }
}

test('removes secrets, credentials, and session values from findings and events', () => {
  const redactor = createExplorationRedactor({
    secrets: new Map([['SHOP_PASSWORD', secretCanary]]),
    credentials: [credentialCanary],
  })
  redactor.add(
    sessionStateValues({
      cookies: [{ name: 'sid', value: cookieCanary }],
      origins: [
        {
          origin: 'http://127.0.0.1:4000',
          localStorage: [{ name: 'token', value: 'canary-local-token-55aa' }],
        },
      ],
    }),
  )

  const redacted = JSON.stringify(
    redactor.record(
      record(
        `${secretCanary} ${credentialCanary} ${cookieCanary} canary-local-token-55aa`,
      ),
    ),
  )
  expect(redacted).not.toContain(secretCanary)
  expect(redacted).not.toContain(credentialCanary)
  expect(redacted).not.toContain(cookieCanary)
  expect(redacted).not.toContain('canary-local-token-55aa')
  expect(redacted).toContain('<secret:SHOP_PASSWORD>')
  expect(redacted).toContain('<redacted>')

  const event = redactor.payload({
    type: 'step-finished',
    scenario: { id: 'explore-abc', name: 'Explore' },
    executionTargetProfile: { id: 'web' },
    scope: {
      scenarioId: 'explore-abc',
      executionTargetProfileId: 'web',
      attempt: 1,
      stepIndex: 1,
    },
    result: {
      index: 1,
      step: { keyword: 'When ', text: `Fill ${secretCanary}`, type: 'action' },
      state: 'passed',
      resolvedActions: [{ description: `Fill ${credentialCanary}` }],
      startedAt: '2026-12-01T12:00:00.000Z',
      finishedAt: '2026-12-01T12:00:01.000Z',
      durationMs: 1_000,
    },
  })
  const serialized = JSON.stringify(event)
  expect(serialized).not.toContain(secretCanary)
  expect(serialized).not.toContain(credentialCanary)
  expect(redactor.text(`value ${secretCanary}`)).toBe(
    'value <secret:SHOP_PASSWORD>',
  )
})

test('keeps short values so ordinary words are not redacted', () => {
  const redactor = createExplorationRedactor({ credentials: ['abc'] })
  expect(redactor.text('abc def')).toBe('abc def')
})

function config(
  baseUrl: string,
  extra: PickleConfig['executionTargetProfiles'] = {},
): PickleConfig {
  return {
    schemaVersion: 1,
    executionTargetProfiles: {
      web: { adapter: 'web', web: { baseUrl } },
      ...extra,
    },
  }
}

test('explores loopback addresses and refuses remote ones without --allow-remote', () => {
  const local = resolveExplorationTarget(config('http://127.0.0.1:4000'), {
    allowRemote: false,
  })
  expect(local).toMatchObject({ profileId: 'web', remote: false })
  expect(
    resolveExplorationTarget(config('http://localhost:3000'), {
      allowRemote: false,
    }).remote,
  ).toBe(false)

  expect(() =>
    resolveExplorationTarget(
      config('https://user:pass@shop.example.com/?key=1'),
      { allowRemote: false },
    ),
  ).toThrow(/not a local address.*--allow-remote/s)
  try {
    resolveExplorationTarget(
      config('https://user:pass@shop.example.com/?key=1'),
      { allowRemote: false },
    )
  } catch (error) {
    expect(String(error)).not.toContain('user:pass')
    expect(String(error)).not.toContain('key=1')
  }
  const remote = resolveExplorationTarget(config('https://shop.example.com'), {
    allowRemote: true,
  })
  expect(remote.remote).toBe(true)
})

test('needs one web profile or an explicit --profile', () => {
  const twoProfiles = config('http://127.0.0.1:4000', {
    staging: { adapter: 'web', web: { baseUrl: 'http://127.0.0.1:5000' } },
    phone: { adapter: 'custom' },
  })
  expect(() =>
    resolveExplorationTarget(twoProfiles, { allowRemote: false }),
  ).toThrow('Choose one with --profile')
  expect(
    resolveExplorationTarget(twoProfiles, {
      allowRemote: false,
      profileId: 'staging',
    }).baseUrl,
  ).toBe('http://127.0.0.1:5000')
  expect(() =>
    resolveExplorationTarget(twoProfiles, {
      allowRemote: false,
      profileId: 'phone',
    }),
  ).toThrow('web profiles only')
  expect(() =>
    resolveExplorationTarget(twoProfiles, {
      allowRemote: false,
      profileId: 'missing',
    }),
  ).toThrow('Unknown execution target profile "missing"')
})
