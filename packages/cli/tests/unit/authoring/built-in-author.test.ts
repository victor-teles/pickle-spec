import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startStudio } from '@pickle-spec/studio'
import type {
  BrowserOptions,
  WebAuthoringModel,
  WebAuthoringRequest,
} from '@pickle-spec/web'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { z } from 'zod'
import { gherkinFromModelText } from '../../../src/authoring/built-in-author'
import { studioAuthoringGateway } from '../../../src/authoring/studio-authoring'
import {
  loadConfig,
  type PickleConfig,
} from '../../../src/configuration/config'
import { resolveConfigSecrets } from '../../../src/configuration/secrets'

const canary = 'pickle-secret-canary-4f1d'
const providerEnvNames = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY']
const checkoutSource = `@pickle:id:speccheckaaaaaaaa @pickle:state:active
Feature: Checkout
  @pickle:id:scnpaybbbbbbbbbb
  Scenario: Pay for the order
    Given I open the basket
    When I pay with a saved card
    Then payment is captured
`
const searchProposal = `Feature: Search
  Scenario: Query the catalog
    Given I open the basket
    When I search for "boots"
    Then results are shown
`

type FakeModel = {
  requests: WebAuthoringRequest[]
  browsers: BrowserOptions[]
  createModel: (browser: BrowserOptions) => WebAuthoringModel
}
type WebProfile = {
  baseUrl: string
  browser: { modelName: string }
}
type DocumentRequestBody = {
  uri: string
  prompt?: string
  source?: string
  create?: boolean
}
const previewSchema = z.object({ source: z.string(), diff: z.string() })
const setupFailureSchema = z.object({ code: z.string(), message: z.string() })

function fakeModel(response: string): FakeModel {
  const requests: WebAuthoringRequest[] = []
  const browsers: BrowserOptions[] = []
  return {
    requests,
    browsers,
    createModel: (browser) => {
      browsers.push(browser)
      return {
        async generate(request) {
          requests.push(request)
          return response
        },
      }
    },
  }
}

const directories: string[] = []
const servers: Array<{ stop(): void }> = []
const savedEnvironment = new Map<string, string | undefined>()

beforeEach(() => {
  for (const name of providerEnvNames) {
    savedEnvironment.set(name, process.env[name])
    delete process.env[name]
  }
})

afterEach(async () => {
  for (const server of servers.splice(0)) server.stop()
  for (const [name, value] of savedEnvironment) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function project(
  web: WebProfile = {
    baseUrl: 'https://shop.example.test',
    browser: { modelName: 'anthropic/claude-sonnet-4-6' },
  },
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'pickle-authoring-'))
  directories.push(root)
  await mkdir(join(root, 'features'), { recursive: true })
  await Bun.write(join(root, 'features', 'checkout.feature'), checkoutSource)
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfiles: { web: { adapter: 'web', web } },
    }),
  )
  return root
}

function gateway(
  root: string,
  model: FakeModel,
  options: {
    authorSpecification?: (input: {
      prompt: string
    }) => Promise<{ source: string }>
    loadConfig?: () => Promise<PickleConfig>
  } = {},
) {
  const loadProjectConfig =
    options.loadConfig ?? (() => loadConfig(undefined, root))
  return {
    async create() {
      return studioAuthoringGateway({
        root,
        config: await loadProjectConfig(),
        extensions: { authorSpecification: options.authorSpecification },
        loadConfig: loadProjectConfig,
        createModel: model.createModel,
      })
    },
  }
}

async function studio(root: string, model: FakeModel) {
  const server = await startStudio({
    project: {
      name: 'Authoring',
      root,
      profiles: ['web'],
      suites: [],
      specifications: [],
    },
    specificationGlobs: 'features/**/*.feature',
    authoring: await gateway(root, model).create(),
    open: false,
    port: 0,
  })
  servers.push(server)
  const url = new URL(server.url)
  const headers = {
    authorization: `Bearer ${server.token}`,
    'content-type': 'application/json',
    origin: url.origin,
  }
  return {
    async request(path: string, method: string, body: DocumentRequestBody) {
      return fetch(new URL(path, url.origin), {
        method,
        headers,
        body: JSON.stringify(body),
      })
    },
  }
}

describe('built-in Specification authoring', () => {
  test('is used when no authorSpecification extension is configured', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic-key'
    const root = await project()
    const model = fakeModel(searchProposal)
    const authoring = await gateway(root, model).create()

    const proposal = await authoring.propose?.({ prompt: 'Search boots' })

    expect(proposal?.source).toBe(searchProposal)
    expect(model.requests).toHaveLength(1)
    expect(model.browsers[0]).toMatchObject({
      modelName: 'anthropic/claude-sonnet-4-6',
      modelApiKey: 'test-anthropic-key',
    })
    expect(authoring.model).toEqual({
      provider: 'anthropic',
      name: 'claude-sonnet-4-6',
    })
  })

  test('a project authorSpecification extension takes precedence', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic-key'
    const root = await project()
    const model = fakeModel(searchProposal)
    const authoring = await gateway(root, model, {
      async authorSpecification() {
        return { source: 'Feature: From the extension\n' }
      },
    }).create()

    const proposal = await authoring.propose?.({ prompt: 'Search boots' })

    expect(proposal?.source).toBe('Feature: From the extension\n')
    expect(model.requests).toHaveLength(0)
  })

  test('returns a reviewable draft proposal and writes only after accept', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic-key'
    const root = await project()
    const client = await studio(root, fakeModel(searchProposal))
    const target = join(root, 'features', 'search.feature')

    const proposed = await client.request('/api/documents/propose', 'POST', {
      prompt: 'Search boots',
      uri: 'features/search.feature',
    })
    expect(proposed.status).toBe(200)
    const preview = previewSchema.parse(await proposed.json())
    expect(preview.source).toContain('@pickle:state:draft')
    expect(preview.diff).toContain('+Feature: Search')
    expect(await Bun.file(target).exists()).toBe(false)

    const accepted = await client.request('/api/documents', 'PUT', {
      uri: 'features/search.feature',
      source: preview.source,
      create: true,
    })
    expect(accepted.status).toBe(200)
    expect(await Bun.file(target).text()).toBe(preview.source)
  })

  test('reports invalid model Gherkin as a failed proposal without writing', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic-key'
    const root = await project()
    const client = await studio(
      root,
      fakeModel('Here is your test:\nScenario without a Feature\n  Given x'),
    )

    const response = await client.request('/api/documents/propose', 'POST', {
      prompt: 'Search boots',
      uri: 'features/search.feature',
    })

    expect(response.status).toBe(400)
    expect(await response.text()).toContain(
      'The model returned Gherkin that does not pass pickle check, so nothing was proposed',
    )
    expect(
      await Bun.file(join(root, 'features', 'search.feature')).exists(),
    ).toBe(false)
  })

  test('rejects proposals that remove existing assertions', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic-key'
    const root = await project()
    const weakened = checkoutSource.replace(
      'Then payment is captured',
      'Then the page loads',
    )
    const authoring = await gateway(root, fakeModel(weakened)).create()

    await expect(
      authoring.propose?.({
        prompt: 'Simplify checkout',
        currentSource: checkoutSource,
      }),
    ).rejects.toThrow(
      'The proposal removes or rewrites existing assertions, so nothing was proposed: "payment is captured"',
    )
  })

  test('explains how to add a model key when none is configured', async () => {
    const root = await project()
    const model = fakeModel(searchProposal)
    const client = await studio(root, model)

    const response = await client.request('/api/documents/propose', 'POST', {
      prompt: 'Search boots',
      uri: 'features/search.feature',
    })

    expect(response.status).toBe(412)
    const failure = setupFailureSchema.parse(await response.json())
    expect(failure.code).toBe('authoring-setup-required')
    expect(failure.message).toContain('ANTHROPIC_API_KEY')
    expect(failure.message).toContain('Settings → Credentials')
    expect(failure.message).toContain('pickle doctor')
    expect(model.requests).toHaveLength(0)
  })

  test('explains that a web profile is required when the project has none', async () => {
    const root = await project()
    const authoring = await gateway(root, fakeModel(searchProposal), {
      loadConfig: async () => ({ schemaVersion: 1 }),
    }).create()

    await expect(
      authoring.propose?.({ prompt: 'Search boots' }),
    ).rejects.toThrow('this project has none')
  })

  test('sends no secrets, .env contents, or base URL credentials to the model', async () => {
    process.env.OPENAI_API_KEY = canary
    const root = await project({
      baseUrl: `https://user:${canary}@shop.example.test/app?token=${canary}#${canary}`,
      browser: { modelName: 'openai/gpt-4.1' },
    })
    await Bun.write(join(root, '.env'), `OPENAI_API_KEY=${canary}\n`)
    const configWithStoredKey = async () =>
      resolveConfigSecrets(
        {
          ...(await loadConfig(undefined, root)),
          secrets: { STORED_KEY: { keychain: 'stored-key' } },
        },
        { get: async () => canary },
      )
    const model = fakeModel(
      `${checkoutSource}  Scenario: Pay with a gift card\n    Then payment is captured\n`,
    )
    const authoring = await gateway(root, model, {
      loadConfig: configWithStoredKey,
    }).create()

    await authoring.propose?.({
      prompt: 'Search boots',
      currentSource: checkoutSource,
    })

    const request = model.requests[0]
    expect(request?.instruction).toContain('Search boots')
    expect(request?.instruction).toContain('https://shop.example.test/app')
    expect(request?.instruction).toContain('Then payment is captured')
    expect(request?.instruction).toContain('Checkout')
    expect(request?.instruction).toContain('## Gherkin language\nen')
    expect(JSON.stringify(request)).not.toContain(canary)
    expect(JSON.stringify(request)).not.toContain('user:')
    // The key reaches only the model client configuration, never the prompt.
    expect(model.browsers[0]?.modelApiKey).toBe(canary)
  })
})

describe('gherkinFromModelText', () => {
  test('unwraps one Markdown code fence', () => {
    expect(
      gherkinFromModelText('```gherkin\nFeature: Search\n```\nDone.'),
    ).toBe('Feature: Search\n')
  })
})
