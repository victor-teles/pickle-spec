import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { PickleConfig } from '../../../src/configuration/config'
import { runDoctorCommand } from '../../../src/doctor/doctor'
import {
  checkForUpdate,
  configuredRegistry,
  detectPackageManager,
  type RegistryFetch,
  type UpdateCheck,
  upgradeCommand,
} from '../../../src/doctor/version-check'

interface RecordedRequest {
  url: string
  headers: Headers
}

function registryAnswering(
  answer: () => Response,
  requests: RecordedRequest[] = [],
): RegistryFetch {
  return async (url, init) => {
    requests.push({ url, headers: new Headers(init.headers) })
    return answer()
  }
}

function latest(version: string): () => Response {
  return () =>
    Response.json({
      name: '@pickle-spec/cli',
      'dist-tags': { latest: version },
    })
}

describe('checkForUpdate', () => {
  test('reports an up-to-date CLI from one abbreviated packument request', async () => {
    const requests: RecordedRequest[] = []
    const result = await checkForUpdate({
      installed: '1.5.3',
      fetch: registryAnswering(latest('1.5.3'), requests),
    })

    expect(result).toEqual({
      kind: 'current',
      installed: '1.5.3',
      latest: '1.5.3',
    })
    expect(requests.map(({ url }) => url)).toEqual([
      'https://registry.npmjs.org/@pickle-spec%2fcli',
    ])
    expect([...(requests[0]?.headers.keys() ?? [])]).toEqual(['accept'])
    expect(requests[0]?.headers.get('accept')).toBe(
      'application/vnd.npm.install-v1+json',
    )
  })

  test('reports a newer published release as outdated', async () => {
    await expect(
      checkForUpdate({
        installed: '1.5.3',
        fetch: registryAnswering(latest('1.6.0')),
      }),
    ).resolves.toEqual({
      kind: 'outdated',
      installed: '1.5.3',
      latest: '1.6.0',
    })
  })

  test('treats a prerelease of the latest version as outdated and a newer one as ahead', async () => {
    await expect(
      checkForUpdate({
        installed: '1.6.0-rc.1',
        fetch: registryAnswering(latest('1.6.0')),
      }),
    ).resolves.toMatchObject({ kind: 'outdated' })
    await expect(
      checkForUpdate({
        installed: '1.7.0-rc.1',
        fetch: registryAnswering(latest('1.6.0')),
      }),
    ).resolves.toEqual({
      kind: 'ahead',
      installed: '1.7.0-rc.1',
      latest: '1.6.0',
    })
  })

  test('honors the configured registry without sending or printing its credentials', async () => {
    const requests: RecordedRequest[] = []
    const registry = configuredRegistry({
      npm_config_registry:
        'https://reader:hunter2@npm.example.test/repository/npm',
    })
    const result = await checkForUpdate({
      installed: '1.5.3',
      registry,
      fetch: registryAnswering(
        () => new Response('denied', { status: 401 }),
        requests,
      ),
    })

    expect(requests.map(({ url }) => url)).toEqual([
      'https://npm.example.test/repository/npm/@pickle-spec%2fcli',
    ])
    expect(requests[0]?.headers.has('authorization')).toBe(false)
    expect(result).toEqual({
      kind: 'unavailable',
      installed: '1.5.3',
      reason: 'the registry answered HTTP 401 (npm.example.test)',
    })
    expect(JSON.stringify(result)).not.toContain('hunter2')
    expect(
      configuredRegistry({
        NPM_CONFIG_REGISTRY: 'https://upper.example.test/',
      }),
    ).toBe('https://upper.example.test/')
    expect(configuredRegistry({ npm_config_registry: '  ' })).toBeUndefined()
  })

  test('turns a network error into an unavailable result', async () => {
    const result = await checkForUpdate({
      installed: '1.5.3',
      async fetch() {
        throw new TypeError(
          'Unable to connect. Is the computer able to access the url?',
        )
      },
    })

    expect(result).toEqual({
      kind: 'unavailable',
      installed: '1.5.3',
      reason:
        'the registry request failed: Unable to connect. Is the computer able to access the url? (registry.npmjs.org)',
    })
  })

  test('stops waiting after the timeout without retrying', async () => {
    let calls = 0
    const result = await checkForUpdate({
      installed: '1.5.3',
      timeoutMs: 20,
      fetch(_url, init) {
        calls += 1
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          )
        })
      },
    })

    expect(calls).toBe(1)
    expect(result).toEqual({
      kind: 'unavailable',
      installed: '1.5.3',
      reason: 'the registry did not answer within 0.02 s (registry.npmjs.org)',
    })
  })

  test.each([
    [
      'not JSON',
      () => new Response('<html>proxy login</html>'),
      'the registry response is not JSON',
    ],
    [
      'no dist-tags',
      () => Response.json({ name: '@pickle-spec/cli' }),
      'the registry response has no valid latest version',
    ],
    [
      'an invalid version',
      latest('latest'),
      'the registry response has no valid latest version',
    ],
  ])('rejects a registry response with %s', async (_name, answer, reason) => {
    await expect(
      checkForUpdate({ installed: '1.5.3', fetch: registryAnswering(answer) }),
    ).resolves.toEqual({
      kind: 'unavailable',
      installed: '1.5.3',
      reason: `${reason} (registry.npmjs.org)`,
    })
  })

  test('does not query a registry that is not a valid URL', async () => {
    const requests: RecordedRequest[] = []
    await expect(
      checkForUpdate({
        installed: '1.5.3',
        registry: 'not a url',
        fetch: registryAnswering(latest('1.6.0'), requests),
      }),
    ).resolves.toMatchObject({ kind: 'unavailable' })
    expect(requests).toEqual([])
  })
})

describe('upgrade command', () => {
  test('matches the project lockfile and defaults to npm', async () => {
    const project = await mkdtemp(join(tmpdir(), 'pickle-upgrade-'))
    try {
      expect(await detectPackageManager(project)).toBe('npm')
      await Bun.write(join(project, 'pnpm-lock.yaml'), '')
      expect(await detectPackageManager(project)).toBe('pnpm')
      await Bun.write(join(project, 'bun.lock'), '')
      expect(await detectPackageManager(project)).toBe('bun')
    } finally {
      await rm(project, { recursive: true, force: true })
    }
    expect(upgradeCommand('bun', '1.6.0')).toBe(
      'bun add --dev @pickle-spec/cli@1.6.0',
    )
    expect(upgradeCommand('npm', '1.6.0')).toBe(
      'npm install --save-dev @pickle-spec/cli@1.6.0',
    )
  })
})

describe('pickle doctor --check-updates', () => {
  const readyConfig: PickleConfig = { schemaVersion: 1 }

  async function doctor(input: {
    checkUpdates: boolean
    update: UpdateCheck
    projectReady?: boolean
  }) {
    const output: string[] = []
    let updateChecks = 0
    const exitCode = await runDoctorCommand(
      { verbose: false, checkUpdates: input.checkUpdates, checkModel: false },
      {
        cwd: '/project',
        async check() {
          if (input.projectReady === false)
            throw new Error('Invalid configuration')
        },
        async load() {
          return readyConfig
        },
        async setup() {
          return []
        },
        async diagnose() {
          return { ready: true, diagnostics: [], uncheckedProfileIds: [] }
        },
        color: false,
        progress: { start() {}, update() {}, stop() {} },
        report(message) {
          output.push(message)
        },
        runtime: {
          cliVersion: '1.5.3',
          bunVersion: '1.4.2',
          platform: 'linux',
          arch: 'x64',
        },
        async checkForUpdate(installed) {
          updateChecks += 1
          expect(installed).toBe('1.5.3')
          return input.update
        },
        async packageManager() {
          return 'bun'
        },
        async checkModels() {
          throw new Error('doctor must not call a model without --check-model')
        },
      },
    )
    return { exitCode, output, updateChecks }
  }

  const outdated: UpdateCheck = {
    kind: 'outdated',
    installed: '1.5.3',
    latest: '1.6.0',
  }

  test('never looks up the registry without the flag', async () => {
    const result = await doctor({ checkUpdates: false, update: outdated })

    expect(result.updateChecks).toBe(0)
    expect(result.exitCode).toBe(0)
    expect(result.output.slice(0, 3)).toEqual([
      'Pickle Spec CLI 1.5.3 · Bun 1.4.2 · linux x64',
      '',
      '1/1 check passed. No issues detected.',
    ])
  })

  test('warns about a newer release with the upgrade command and keeps exit code 0', async () => {
    const result = await doctor({ checkUpdates: true, update: outdated })

    expect(result.updateChecks).toBe(1)
    expect(result.exitCode).toBe(0)
    expect(result.output.slice(0, 6)).toEqual([
      'Pickle Spec CLI 1.5.3 · Bun 1.4.2 · linux x64',
      '! Pickle Spec CLI 1.6.0 is available (installed 1.5.3).',
      'Advice:',
      '  Upgrade: bun add --dev @pickle-spec/cli@1.6.0',
      '  Read the Upgrading notes of each newer release first: https://github.com/victor-teles/pickle-spec/blob/main/CHANGELOG.md',
      '',
    ])
  })

  test('reports a skipped check without changing the exit code', async () => {
    const unavailable: UpdateCheck = {
      kind: 'unavailable',
      installed: '1.5.3',
      reason: 'the registry did not answer within 3 s (registry.npmjs.org)',
    }
    const ready = await doctor({ checkUpdates: true, update: unavailable })
    const blocked = await doctor({
      checkUpdates: true,
      update: unavailable,
      projectReady: false,
    })

    expect(ready.exitCode).toBe(0)
    expect(blocked.exitCode).toBe(2)
    expect(ready.output.slice(1, 3)).toEqual([
      '○ Update check skipped',
      '  Could not check for a newer release: the registry did not answer within 3 s (registry.npmjs.org).',
    ])
  })

  test('confirms an up-to-date or newer installation', async () => {
    const current = await doctor({
      checkUpdates: true,
      update: { kind: 'current', installed: '1.5.3', latest: '1.5.3' },
    })
    const ahead = await doctor({
      checkUpdates: true,
      update: { kind: 'ahead', installed: '1.5.3', latest: '1.5.2' },
    })

    expect(current.output[1]).toBe(
      '✔ Pickle Spec CLI is up to date (latest release 1.5.3).',
    )
    expect(ahead.output[1]).toBe(
      '✔ Pickle Spec CLI 1.5.3 is newer than the latest release (1.5.2).',
    )
  })
})
