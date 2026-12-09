import { expect, test } from 'vitest'
import {
  createSecretRedactor,
  projectSecretValues,
} from '../../../src/mcp/mcp-redaction'

test('collects provider, configured, and referenced secret values', () => {
  const values = projectSecretValues(
    {
      schemaVersion: 1,
      secrets: { APP_TOKEN: { keychain: 'APP_TOKEN' } },
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: {
            baseUrl: 'https://example.com',
            browser: { modelApiKey: 'configured-model-key' },
          },
        },
      },
    },
    {
      OPENAI_API_KEY: 'provider-key-value',
      APP_TOKEN: 'referenced-token',
      UNRELATED: 'not-a-secret-value',
      ANTHROPIC_API_KEY: 'abc',
    },
  )
  expect(values.toSorted()).toEqual([
    'configured-model-key',
    'provider-key-value',
    'referenced-token',
  ])
})

test('collects stored values of declared secrets used by secret handles', () => {
  const values = projectSecretValues(
    {
      schemaVersion: 1,
      secrets: { ADMIN_PASSWORD: { keychain: 'admin-password' } },
    },
    {},
    ['canary-stored-admin-password', 'abc'],
  )

  expect(values).toEqual(['canary-stored-admin-password'])
})

test('redacts secret values in nested JSON strings and keys', () => {
  const redactor = createSecretRedactor(() => ['secret-a', 'secret-a-long'])
  expect(
    redactor.json({
      message: 'failed with secret-a-long and secret-a',
      list: ['secret-a', 3, true, null],
      'key-secret-a': { nested: 'ok' },
    }),
  ).toEqual({
    message: 'failed with <redacted> and <redacted>',
    list: ['<redacted>', 3, true, null],
    'key-<redacted>': { nested: 'ok' },
  })
})

test('removes a secret fragment left at the end of truncated text', () => {
  const redactor = createSecretRedactor(() => ['sk-live-abcdef', 'other-key'])
  expect(redactor.truncatedText('token sk-live-abcdef then sk-live-a')).toBe(
    'token <redacted> then ',
  )
  expect(redactor.truncatedText('ends with oth')).toBe('ends with ')
  expect(redactor.truncatedText('no fragment here')).toBe('no fragment here')
})
