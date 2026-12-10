import type { z } from 'zod'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { loadConfig } from '../../../src/configuration/config'
import { writeConfigFile } from '../../support/config-file'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function loadProcessConfig(config: Record<string, z.core.util.JSONType>) {
  const root = await mkdtemp(join(tmpdir(), 'pickle-services-config-'))
  directories.push(root)
  await writeConfigFile(root, { schemaVersion: 1, ...config })
  return loadConfig(undefined, root)
}

test('accepts services and hooks with secret handles in env', async () => {
  const config = await loadProcessConfig({
    services: {
      mail: {
        command: 'bun mail.ts',
        port: 1025,
        env: { MAIL_PASSWORD: '<secret:MAIL_PASSWORD>' },
        exports: { MAIL_PORT: '{port}' },
      },
      api: {
        command: 'bun api.ts',
        url: 'http://localhost:4000',
        readinessPath: '/health',
        exports: { API_URL: '{url}' },
      },
    },
    hooks: {
      beforeScenario: [
        {
          command: 'bun scripts/seed.ts',
          tags: '@orders and not @read-only',
          env: { ADMIN_TOKEN: 'Bearer <secret:ADMIN_TOKEN>' },
          timeoutMs: 5_000,
        },
      ],
      afterFeature: [{ command: 'bun scripts/reset.ts', cwd: 'tools' }],
    },
  })

  expect(Object.keys(config.services ?? {})).toEqual(['mail', 'api'])
  expect(config.hooks?.beforeScenario?.[0]?.tags).toBe(
    '@orders and not @read-only',
  )
})

test.each([
  [
    'a secret handle in a command',
    { services: { db: { command: 'start <secret:DB>', port: 5432 } } },
    'services.command must not contain a <secret:NAME> handle',
  ],
  [
    'a secret handle in exports',
    {
      services: {
        db: { command: 'db', port: 5432, exports: { DB: '<secret:DB>' } },
      },
    },
    'services.exports must not contain a <secret:NAME> handle',
  ],
  [
    'a service without readiness',
    { services: { db: { command: 'db' } } },
    'services entries require url or port for readiness',
  ],
  [
    '{url} without a url',
    {
      services: { db: { command: 'db', port: 5432, exports: { U: '{url}' } } },
    },
    'services.exports uses {url}, which requires services.url',
  ],
  [
    'an invalid environment variable name',
    { services: { db: { command: 'db', port: 5432, env: { 'A-B': 'x' } } } },
    'services.env key "A-B" must be an environment variable name',
  ],
  [
    'an invalid service name',
    { services: { 'my db': { command: 'db', port: 5432 } } },
    'services key "my db" must be 1 to 64 letters',
  ],
  [
    'a secret handle in a hook command',
    { hooks: { beforeScenario: [{ command: 'seed <secret:TOKEN>' }] } },
    'hooks.command must not contain a <secret:NAME> handle',
  ],
  [
    'an invalid tag expression',
    { hooks: { afterScenario: [{ command: 'reset', tags: '@a and' }] } },
    'hooks.tags is not a valid tag expression',
  ],
  [
    'an unknown hook phase',
    { hooks: { beforeAll: [{ command: 'reset' }] } },
    'hooks.beforeAll is not supported',
  ],
])('rejects %s', async (_name, config, message) => {
  await expect(loadProcessConfig(config)).rejects.toThrow(message)
})
