import {
  fillCachePayloadValidator as validator,
  type FillCachePayload,
} from '../../support/execution-cache-payload'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type ExecutionCacheEnvelope,
  openLocalExecutionCache,
  serializeExecutionCacheEnvelope,
} from '@pickle-spec/runner'
import { afterEach, describe, expect, test } from 'vitest'
import { loadConfig } from '../../../src/configuration/config'
import { runCacheCommand } from '../../../src/execution-cache/cache'
import {
  defaultCacheMode,
  openProjectCache,
} from '../../../src/execution-cache/project-cache'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})

async function tempRoot(name: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), `${name}-`))
  roots.push(root)
  return root
}

describe('Execution cache configuration', () => {
  test('loads a positive cache budget and rejects invalid values', async () => {
    const projectRoot = await tempRoot('pickle-project')
    await Bun.write(
      join(projectRoot, 'valid.jsonc'),
      JSON.stringify({ schemaVersion: 1, cache: { maxBytes: 4096 } }),
    )
    await Bun.write(
      join(projectRoot, 'invalid.jsonc'),
      JSON.stringify({ schemaVersion: 1, cache: { maxBytes: 0 } }),
    )

    expect(await loadConfig('valid.jsonc', projectRoot)).toMatchObject({
      cache: { maxBytes: 4096 },
    })
    await expect(loadConfig('invalid.jsonc', projectRoot)).rejects.toThrow(
      'cache.maxBytes must be an integer greater than or equal to 1',
    )
  })
})

describe('project id configuration', () => {
  test('accepts a stable project id and rejects unsafe ones', async () => {
    const projectRoot = await tempRoot('pickle-project')
    const write = (name: string, projectId: string) =>
      Bun.write(
        join(projectRoot, name),
        JSON.stringify({ schemaVersion: 1, projectId }),
      )
    await write('valid.jsonc', 'shop-app.web_7f3a')
    await write('spaces.jsonc', 'shop app')
    await write('short.jsonc', 'ab')

    expect(await loadConfig('valid.jsonc', projectRoot)).toMatchObject({
      projectId: 'shop-app.web_7f3a',
    })
    for (const name of ['spaces.jsonc', 'short.jsonc']) {
      await expect(loadConfig(name, projectRoot)).rejects.toThrow(
        'projectId must be 3 to 128 letters',
      )
    }
  })
})

describe('cache mode', () => {
  const shared = { sharedDirectory: '/project/.pickle/cache' }

  test('a shared cache is read-only in CI and read-write elsewhere', () => {
    expect(defaultCacheMode(shared, { CI: 'true' })).toBe('read-only')
    expect(defaultCacheMode(shared, { CI: '1' })).toBe('read-only')
    expect(defaultCacheMode(shared, { CI: 'false' })).toBe('read-write')
    expect(defaultCacheMode(shared, {})).toBe('read-write')
  })

  test('a checkout cache keeps writing in CI, as before', () => {
    expect(defaultCacheMode({}, { CI: 'true' })).toBe('read-write')
  })
})

describe('pickle cache commands', () => {
  test('lists entries and stats for a shared project cache', async () => {
    const projectRoot = await tempRoot('pickle-project')
    const cacheRoot = await tempRoot('pickle-cache')
    await Bun.write(
      join(projectRoot, 'pickle.config.jsonc'),
      JSON.stringify({ schemaVersion: 1, projectId: 'shop-app' }),
    )
    const cache = await openProjectCache({
      root: projectRoot,
      config: { projectId: 'shop-app' },
      cacheRoot,
      env: {},
    })
    const envelope: ExecutionCacheEnvelope<FillCachePayload> = {
      schemaVersion: 2,
      key: {
        projectKey: cache.projectKey,
        scenarioId: 'features/checkout.feature#pay',
        scenarioRevision: '0123456789abcdef',
        executionTargetProfileId: 'web',
        targetConfigurationFingerprint: 'target-config-v1',
        applicationRevision: 'any',
        adapterKind: 'test',
        adapterCacheSchemaVersion: 'test.1',
      },
      requiredVariables: ['card'],
      adapterPayload: { operation: 'fill', value: { variable: 'card' } },
    }
    await cache.write(serializeExecutionCacheEnvelope(envelope, validator), {
      sourceRunId: 'run-1',
      evaluationInferenceCount: 3,
    })
    const messages: string[] = []
    const options = {
      projectRoot,
      cacheRoot,
      env: {},
      report: (message: string) => messages.push(message),
    }

    expect(await runCacheCommand({ operation: 'ls' }, options)).toBe(0)
    expect(messages[0]).toMatch(/^PROFILE\s+SCENARIO\s+REVISION\s+APPLICATION/)
    expect(messages[1]).toMatch(
      /^web\s+features\/checkout\.feature#pay\s+0123456789ab\s+any\s+\d+ B/,
    )

    messages.length = 0
    expect(await runCacheCommand({ operation: 'stats' }, options)).toBe(0)
    expect(messages).toEqual([
      'Execution cache',
      '  Project:          shop-app (shared by every checkout with this projectId)',
      '  Shared directory: .pickle/cache',
      '  Default mode:     read-write; read-only when CI is set',
      expect.stringMatching(/^ {2}Entries: {10}1 \(\d+ B\)$/),
      '  By profile:       web 1',
      '  Recorded with:    3 model calls; Replay makes none',
    ])
  })

  test('inspects only metadata and clears the selected checkout', async () => {
    const projectRoot = await tempRoot('pickle-project')
    const cacheRoot = await tempRoot('pickle-cache')
    const cache = await openLocalExecutionCache({ projectRoot, cacheRoot })
    const key = {
      projectKey: cache.projectKey,
      scenarioId: 'scenario-checkout',
      scenarioRevision: 'scenario-v1',
      executionTargetProfileId: 'chromium',
      targetConfigurationFingerprint: 'target-config-v1',
      applicationRevision: 'application-v1',
      adapterKind: 'test',
      adapterCacheSchemaVersion: 'test.1',
    }
    const envelope: ExecutionCacheEnvelope<FillCachePayload> = {
      schemaVersion: 2,
      key,
      requiredVariables: ['password'],
      adapterPayload: {
        operation: 'fill',
        value: { variable: 'password' },
      },
    }
    await cache.write(serializeExecutionCacheEnvelope(envelope, validator), {
      sourceRunId: 'run-1',
      evaluationInferenceCount: 1,
    })
    const messages: string[] = []
    const options = {
      projectRoot,
      cacheRoot,
      report: (message: string) => messages.push(message),
    }

    expect(await runCacheCommand({ operation: 'inspect' }, options)).toBe(0)
    const inspection = messages.at(-1) ?? ''
    expect(inspection).toContain('scenario-checkout')
    expect(inspection).toContain('payloadDigest')
    expect(inspection).not.toContain('adapterPayload')
    expect(inspection).not.toContain('serializedEnvelope')
    expect(inspection).not.toContain('password')

    expect(await runCacheCommand({ operation: 'clear' }, options)).toBe(0)
    expect(messages.at(-1)).toBe('Cleared 1 Execution cache entry')
    expect(await cache.inspect()).toEqual([])
  })
})
