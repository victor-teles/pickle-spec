import { describe, expect, test } from 'vitest'
import { studioConfigPatchSchema } from '../../../src/features/project/project.schemas'

describe('studioConfigPatchSchema', () => {
  test('accepts the approved web fields and server settings', () => {
    const patch = {
      expectedRevision: 'abc',
      webProfiles: {
        web: {
          baseUrl: 'http://localhost:3000',
          browser: { modelName: 'openai/gpt-4.1-mini' },
        },
      },
      server: {
        command: 'bun run dev',
        url: 'http://localhost:3000',
        port: null,
        readinessPath: '/health',
        reuseExisting: true,
      },
    }
    expect(studioConfigPatchSchema.parse(patch)).toEqual(patch)
    expect(
      studioConfigPatchSchema.parse({
        webProfiles: { web: { browser: { modelName: null } } },
      }),
    ).toEqual({ webProfiles: { web: { browser: { modelName: null } } } })
  })

  test.each([
    [
      'a model API key',
      { webProfiles: { web: { browser: { modelApiKey: 'sk-1' } } } },
    ],
    [
      'browser environment',
      { webProfiles: { web: { browser: { environment: 'browserbase' } } } },
    ],
    ['screenshots', { webProfiles: { web: { screenshots: { mode: 'off' } } } }],
    ['web profile mode', { webProfiles: { web: { profile: 'fast' } } }],
    ['server output', { server: { output: { stdout: true } } }],
    ['server poll interval', { server: { pollIntervalMs: 10 } }],
    ['a legacy top-level web block', { web: { baseUrl: 'http://localhost' } }],
    ['execution settings', { execution: { stepTimeoutMs: 1 } }],
    ['retention', { retention: { days: 1 } }],
  ])('rejects %s', (_name, patch) => {
    expect(studioConfigPatchSchema.safeParse(patch).success).toBe(false)
  })

  test('rejects invalid value types for approved fields', () => {
    expect(
      studioConfigPatchSchema.safeParse({ server: { port: -1 } }).success,
    ).toBe(false)
    expect(
      studioConfigPatchSchema.safeParse({
        webProfiles: { web: { baseUrl: 1 } },
      }).success,
    ).toBe(false)
  })
})
