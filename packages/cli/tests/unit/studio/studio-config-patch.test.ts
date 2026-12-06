import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type CredentialStore,
  StudioConfigConflictError,
} from '@pickle-spec/studio'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { configRevision, loadConfig } from '../../../src/configuration/config'
import {
  loadStudioProject,
  patchStudioConfig,
  saveStudioCredential,
  testStudioCredentials,
} from '../../../src/studio/studio-project'

const providerEnvNames = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GOOGLE_API_KEY',
  'GEMINI_API_KEY',
]
const savedEnvironment = new Map<string, string | undefined>()
let root = ''

function memoryCredentials(): CredentialStore & {
  values: Map<string, string>
} {
  const values = new Map<string, string>()
  return {
    values,
    async get(name) {
      return values.get(name)
    },
    async has(name) {
      return values.has(name)
    },
    async set(name, secret) {
      values.set(name, secret)
    },
  }
}

const commentedConfig = `// Pickle Spec project configuration
{
  "schemaVersion": 1,
  "specifications": "features/**/*.feature", // where Specifications live

  /* The web target used by pickle run and Studio. */
  "executionTargetProfiles": {
    "web": {
      "adapter": "web",
      "web": {
        // Point this at the local dev server.
        "baseUrl": "http://localhost:3000",
        "browser": {
          "modelName": "anthropic/claude-sonnet-4-6", // default provider
          "headless": true,
        },
      },
    },
  },
}
`

async function writeConfig(source: string) {
  await Bun.write(join(root, 'pickle.config.jsonc'), source)
}

async function readConfig() {
  return Bun.file(join(root, 'pickle.config.jsonc')).text()
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pickle-studio-config-'))
  for (const name of providerEnvNames) {
    savedEnvironment.set(name, process.env[name])
    delete process.env[name]
  }
})

afterEach(async () => {
  for (const [name, value] of savedEnvironment) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  await rm(root, { recursive: true, force: true })
})

describe('patchStudioConfig', () => {
  test('writes base URL, model, and a new server block without losing comments', async () => {
    await writeConfig(commentedConfig)
    const context = { root, credentials: memoryCredentials() }
    const before = await loadStudioProject(context)

    const project = await patchStudioConfig(context, {
      expectedRevision: before.configRevision,
      webProfiles: {
        web: {
          baseUrl: ' http://127.0.0.1:4100 ',
          browser: { modelName: 'openai/gpt-4.1-mini' },
        },
      },
      server: { command: 'bun run dev', url: 'http://127.0.0.1:4100' },
    })

    expect(await readConfig()).toBe(
      commentedConfig
        .replace('http://localhost:3000', 'http://127.0.0.1:4100')
        .replace('anthropic/claude-sonnet-4-6', 'openai/gpt-4.1-mini')
        .replace(
          '    },\n  },\n}\n',
          '    },\n  },\n  "server": {\n    "command": "bun run dev",\n    "url": "http://127.0.0.1:4100"\n  },\n}\n',
        ),
    )
    expect(project.webProfiles).toEqual([
      {
        id: 'web',
        baseUrl: 'http://127.0.0.1:4100',
        modelName: 'openai/gpt-4.1-mini',
        effectiveModelName: 'openai/gpt-4.1-mini',
        credentialVariables: ['OPENAI_API_KEY'],
      },
    ])
    expect(project.server).toEqual({
      command: 'bun run dev',
      url: 'http://127.0.0.1:4100',
    })
    expect(project.configRevision).toBe(configRevision(await readConfig()))
  })

  test('clears the model and server fields with null and keeps the rest', async () => {
    await writeConfig(`{
  "schemaVersion": 1,
  "server": {
    "command": "bun run dev", // starts the app
    "url": "http://localhost:3000",
    "startupTimeoutMs": 30000 // slow machines
  },
  "executionTargetProfiles": {
    "web": {
      "adapter": "web",
      "web": {
        "baseUrl": "http://localhost:3000",
        "browser": { "modelName": "anthropic/claude-sonnet-4-6" }
      }
    }
  }
}
`)
    const context = { root, credentials: memoryCredentials() }
    await patchStudioConfig(context, {
      webProfiles: { web: { browser: { modelName: null } } },
      server: { command: null },
    })

    const written = await readConfig()
    expect(written).not.toContain('modelName')
    expect(written).not.toContain('bun run dev')
    expect(written).toContain('"startupTimeoutMs": 30000 // slow machines')
    const config = await loadConfig(undefined, root)
    expect(config.server).toEqual({
      url: 'http://localhost:3000',
      startupTimeoutMs: 30000,
    })
    expect(config.executionTargetProfiles?.web?.web).toEqual({
      baseUrl: 'http://localhost:3000',
    })
  })

  test('rejects an edit based on an outdated file revision', async () => {
    await writeConfig(commentedConfig)
    const context = { root, credentials: memoryCredentials() }
    const before = await loadStudioProject(context)
    await writeConfig(commentedConfig.replace('3000', '3001'))

    await expect(
      patchStudioConfig(context, {
        expectedRevision: before.configRevision,
        webProfiles: { web: { baseUrl: 'http://127.0.0.1:4100' } },
      }),
    ).rejects.toBeInstanceOf(StudioConfigConflictError)
    expect(await readConfig()).toContain('http://localhost:3001')
  })

  test('refuses web edits for non-web profiles and invalid values without writing', async () => {
    const source = `{
  "schemaVersion": 1,
  "executionTargetProfiles": { "chrome": { "adapter": "custom" } } // custom
}
`
    await writeConfig(source)
    const context = { root, credentials: memoryCredentials() }
    await expect(
      patchStudioConfig(context, {
        webProfiles: { chrome: { baseUrl: 'http://127.0.0.1:4100' } },
      }),
    ).rejects.toThrow('Select the web adapter')
    await expect(
      patchStudioConfig(context, {
        webProfiles: { missing: { baseUrl: 'http://127.0.0.1:4100' } },
      }),
    ).rejects.toThrow('Unknown execution target profile "missing"')
    await expect(
      patchStudioConfig(context, {
        server: { command: 'bun run dev' },
      }),
    ).rejects.toThrow('server.command requires server.url or server.port')
    expect(await readConfig()).toBe(source)
  })

  test('asks for pickle migrate before editing a legacy top-level web block', async () => {
    const source = `{
  "schemaVersion": 1,
  "web": { "baseUrl": "http://localhost:3000" }
}
`
    await writeConfig(source)
    await expect(
      patchStudioConfig(
        { root, credentials: memoryCredentials() },
        { webProfiles: { web: { baseUrl: 'http://127.0.0.1:4100' } } },
      ),
    ).rejects.toThrow('Run pickle migrate')
    expect(await readConfig()).toBe(source)
  })

  test('keeps comments when suites and profiles are saved', async () => {
    await writeConfig(commentedConfig)
    const context = { root, credentials: memoryCredentials() }
    await patchStudioConfig(context, {
      suites: { smoke: { tagExpression: '@smoke' } },
      executionTargetProfiles: {
        web: { adapter: 'web', capabilities: ['geolocation'] },
      },
    })
    const written = await readConfig()
    expect(written).toContain('// Point this at the local dev server.')
    expect(written).toContain(
      '/* The web target used by pickle run and Studio. */',
    )
    expect(written).toContain('"tagExpression": "@smoke"')
    const config = await loadConfig(undefined, root)
    expect(config.executionTargetProfiles?.web).toMatchObject({
      adapter: 'web',
      capabilities: ['geolocation'],
      web: { baseUrl: 'http://localhost:3000' },
    })
  })

  test('creates the configuration file when it does not exist', async () => {
    const context = { root, credentials: memoryCredentials() }
    await patchStudioConfig(context, {
      executionTargetProfiles: { chrome: { adapter: 'custom' } },
    })
    expect(await loadConfig(undefined, root)).toEqual({
      schemaVersion: 1,
      executionTargetProfiles: { chrome: { adapter: 'custom' } },
    })
  })
})

describe('Studio credentials', () => {
  test('stores the key under the provider variable and reports only presence', async () => {
    await writeConfig(commentedConfig)
    const credentials = memoryCredentials()
    const context = { root, credentials }

    const blocked = await testStudioCredentials(context)
    expect(blocked.ready).toBe(false)
    expect(blocked.results[0]).toMatchObject({
      profileIds: ['web'],
      status: 'blocked',
    })
    expect(blocked.results[0]?.remediation).toContain('ANTHROPIC_API_KEY')

    const project = await saveStudioCredential(context, {
      name: 'ANTHROPIC_API_KEY',
      secret: 'sk-unit-secret',
    })
    expect(credentials.values.get('ANTHROPIC_API_KEY')).toBe('sk-unit-secret')
    expect(project.secrets).toEqual([
      { name: 'ANTHROPIC_API_KEY', present: true },
    ])
    const written = await readConfig()
    expect(written).not.toContain('sk-unit-secret')
    expect(written).toContain('// default provider')

    const ready = await testStudioCredentials(context)
    expect(ready).toEqual({
      ready: true,
      results: [
        {
          profileIds: ['web'],
          status: 'ready',
          message: 'A model API key is available.',
        },
      ],
    })
    expect(JSON.stringify(ready)).not.toContain('sk-unit-secret')
  })

  test('reports a blocked check when no web profile uses a model', async () => {
    await writeConfig('{ "schemaVersion": 1 }')
    const result = await testStudioCredentials({
      root,
      credentials: memoryCredentials(),
    })
    expect(result.ready).toBe(false)
    expect(result.results[0]?.message).toBe(
      'No web execution target profile uses a model.',
    )
  })
})
