import { afterEach, beforeEach, expect, test } from 'vitest'
import type { PickleConfig } from '../../../src/configuration/config'
import {
  diagnoseProjectSetup,
  type SetupCheckDependencies,
} from '../../../src/doctor/setup-checks'

let savedKey: string | undefined

beforeEach(() => {
  savedKey = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
})

afterEach(() => {
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = savedKey
})

function webConfig(overrides: Partial<PickleConfig> = {}): PickleConfig {
  return {
    schemaVersion: 1,
    executionTargetProfiles: {
      web: { adapter: 'web', web: { baseUrl: 'http://localhost:3000' } },
    },
    ...overrides,
  }
}

function dependencies(
  reachable: boolean,
  stored: readonly string[] = [],
): SetupCheckDependencies {
  return {
    async credentials() {
      return {
        async has(name: string) {
          return stored.includes(name)
        },
      }
    },
    async reachable() {
      return reachable
    },
  }
}

test('blocks a web profile without a model key or a reachable application', async () => {
  const diagnostics = await diagnoseProjectSetup(
    webConfig(),
    dependencies(false),
  )

  expect(diagnostics).toEqual([
    {
      profileIds: ['web'],
      diagnostic: {
        id: 'web.model-credential',
        kind: 'blocked',
        message: 'No API key for model "anthropic/claude-sonnet-4-6"',
        remediation: [
          {
            summary:
              'Execution target profile "web" uses model "anthropic/claude-sonnet-4-6" without an API key. ' +
              'Set ANTHROPIC_API_KEY in .env, or store the key in pickle studio → Settings → Credentials.',
          },
        ],
      },
    },
    {
      profileIds: ['web'],
      diagnostic: {
        id: 'web.application',
        kind: 'blocked',
        message: 'http://localhost:3000 does not respond',
        remediation: [
          {
            summary:
              'Start the application, correct web.baseUrl, or add server.command so pickle run starts it.',
          },
        ],
      },
    },
  ])
})

test('accepts a stored key and an application that pickle run starts', async () => {
  const diagnostics = await diagnoseProjectSetup(
    webConfig({
      secrets: { ANTHROPIC_API_KEY: { keychain: 'ANTHROPIC_API_KEY' } },
      server: { command: 'bun run dev', url: 'http://localhost:3000' },
    }),
    dependencies(false, ['ANTHROPIC_API_KEY']),
  )

  expect(diagnostics.map(({ diagnostic }) => diagnostic)).toEqual([
    {
      id: 'web.model-credential',
      kind: 'ready',
      message: 'A model API key is available.',
    },
    {
      id: 'web.application',
      kind: 'ready',
      message:
        'http://localhost:3000 is not running; pickle run starts it with "bun run dev".',
    },
  ])
})

test('does not probe non-HTTP application URLs or custom profiles', async () => {
  const diagnostics = await diagnoseProjectSetup(
    {
      schemaVersion: 1,
      executionTargetProfiles: {
        inline: {
          adapter: 'web',
          web: {
            baseUrl: 'data:text/html,<h1>Hi</h1>',
            browser: { modelApiKey: 'configured' },
          },
        },
        device: { adapter: 'custom' },
      },
    },
    dependencies(false),
  )

  expect(diagnostics).toEqual([
    {
      profileIds: ['inline'],
      diagnostic: {
        id: 'web.model-credential',
        kind: 'ready',
        message: 'A model API key is available.',
      },
    },
  ])
})
