import { afterEach, beforeEach, expect, test } from 'vitest'
import type { PickleConfig } from '../../../src/configuration/config'
import {
  missingModelCredentialMessage,
  missingModelCredentials,
  resolveConfigSecrets,
} from '../../../src/configuration/secrets'
import { requiredValue } from '../../../src/required-value'

const providerEnvNames = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GOOGLE_API_KEY',
  'GEMINI_API_KEY',
]
const savedEnvironment = new Map<string, string | undefined>()

beforeEach(() => {
  for (const name of providerEnvNames) {
    savedEnvironment.set(name, process.env[name])
    delete process.env[name]
  }
})

afterEach(() => {
  for (const [name, value] of savedEnvironment) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

function credentialStore(values: Record<string, string>) {
  return {
    async get(name: string) {
      return values[name]
    },
    async has(name: string) {
      return name in values
    },
  }
}

function webConfig(
  modelNames: Record<string, string>,
  secrets?: PickleConfig['secrets'],
): PickleConfig {
  return {
    schemaVersion: 1,
    secrets,
    executionTargetProfiles: Object.fromEntries(
      Object.entries(modelNames).map(([id, modelName]) => [
        id,
        {
          adapter: 'web',
          web: { baseUrl: 'https://example.test', browser: { modelName } },
        },
      ]),
    ),
  }
}

test('supplies a stored key to every web profile', async () => {
  const config = webConfig(
    {
      first: 'anthropic/claude-sonnet-4-6',
      second: 'anthropic/claude-sonnet-4-6',
    },
    { ANTHROPIC_API_KEY: { keychain: 'ANTHROPIC_API_KEY' } },
  )

  const resolved = await resolveConfigSecrets(
    config,
    credentialStore({ ANTHROPIC_API_KEY: 'stored-key' }),
  )

  for (const id of ['first', 'second']) {
    expect(
      resolved.executionTargetProfiles?.[id]?.web?.browser?.modelApiKey,
    ).toBe('stored-key')
  }
})

test("prefers the credential named after the model provider's variable", async () => {
  const config = webConfig(
    { web: 'openai/gpt-5' },
    {
      ANTHROPIC_API_KEY: { keychain: 'ANTHROPIC_API_KEY' },
      OPENAI_API_KEY: { keychain: 'OPENAI_API_KEY' },
    },
  )

  const resolved = await resolveConfigSecrets(
    config,
    credentialStore({
      ANTHROPIC_API_KEY: 'anthropic-key',
      OPENAI_API_KEY: 'openai-key',
    }),
  )

  expect(resolved.executionTargetProfiles?.web?.web?.browser?.modelApiKey).toBe(
    'openai-key',
  )
})

test('leaves environment keys in charge when the provider variable is set', async () => {
  process.env.ANTHROPIC_API_KEY = 'environment-key'
  const config = webConfig(
    { web: 'anthropic/claude-sonnet-4-6' },
    { stored: { keychain: 'stored' } },
  )

  const resolved = await resolveConfigSecrets(
    config,
    credentialStore({ stored: 'stored-key' }),
  )

  expect(
    resolved.executionTargetProfiles?.web?.web?.browser?.modelApiKey,
  ).toBeUndefined()
})

test('reports web profiles without a model key and names the provider variable', async () => {
  const config = webConfig({ web: 'anthropic/claude-sonnet-4-6' })

  const missing = await missingModelCredentials(config, credentialStore({}))

  expect(missing).toEqual([
    {
      profileId: 'web',
      modelName: 'anthropic/claude-sonnet-4-6',
      envNames: ['ANTHROPIC_API_KEY'],
    },
  ])
  expect(missingModelCredentialMessage(requiredValue(missing[0]))).toBe(
    'Execution target profile "web" uses model "anthropic/claude-sonnet-4-6" without an API key. ' +
      'Set ANTHROPIC_API_KEY in .env, or store the key in pickle studio → Settings → Credentials.',
  )
})

test('does not accept another provider key for the configured model', async () => {
  process.env.OPENAI_API_KEY = 'openai-key'
  const config = webConfig({ web: 'anthropic/claude-sonnet-4-6' })

  expect(
    await missingModelCredentials(config, credentialStore({})),
  ).toHaveLength(1)
})
