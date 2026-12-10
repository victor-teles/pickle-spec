import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test } from 'vitest'
import { studioCredentialCheckSchema } from '../../../src/features/project/project.schemas'
import { CredentialSettings } from '../../../src/features/settings/credential-settings'
import type { ConfigurableProject } from '../../../src/features/settings/settings-types'
import type {
  StudioCredentialCheck,
  StudioProject,
} from '../../../src/server/contracts'
import { startStudio } from '../../../src/server/server'

const servers: Array<{ stop(): void }> = []
const directories: string[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) server.stop()
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

const providers = [
  { id: 'anthropic', variables: ['ANTHROPIC_API_KEY'] },
  { id: 'openai', variables: ['OPENAI_API_KEY'] },
]

function render(project: ConfigurableProject): string {
  return renderToStaticMarkup(
    <CredentialSettings
      project={project}
      api={async () => {
        throw new Error('not called while rendering')
      }}
      onProject={() => {}}
      onError={() => {}}
    />,
  )
}

test('discloses the cost of Test key next to the button', () => {
  const markup = render({ modelProviders: providers, webProfiles: [] })

  expect(markup).toContain('Test key')
  expect(markup).toContain(
    'Test key sends one short request to each configured model (about 15 input tokens and a one-word reply), billed by your provider.',
  )
})

test('stores the key of an OpenAI-compatible endpoint under its apiKeyEnv', () => {
  const markup = render({
    modelProviders: providers,
    webProfiles: [
      {
        id: 'web',
        baseUrl: 'http://localhost:3000',
        effectiveModelName: 'openai-compatible/llama3.1',
        credentialVariables: ['OPENROUTER_API_KEY'],
      },
    ],
  })

  expect(markup).toContain('Variable name')
  expect(markup).toContain('value="OPENROUTER_API_KEY"')
  expect(markup).toContain('Stored as OPENROUTER_API_KEY.')
})

test('POST /api/credentials/test returns the real check result', async () => {
  const check: StudioCredentialCheck = {
    ready: false,
    results: [
      {
        profileIds: ['web'],
        status: 'blocked',
        message:
          'The provider rejected the API key for model "openai/gpt-4.1" (HTTP 401).',
        remediation: 'Replace the key in OPENAI_API_KEY.',
      },
    ],
  }
  let checks = 0
  const root = await mkdtemp(join(tmpdir(), 'studio-credentials-'))
  directories.push(root)
  const project: StudioProject = {
    name: 'Credentials test',
    root,
    profiles: ['web'],
    suites: [],
    specifications: [],
  }
  const server = await startStudio({
    project,
    gateway: {
      async start() {
        throw new Error('not used')
      },
      async snapshot(id) {
        return { id, events: [] }
      },
      async cancel() {},
    },
    management: {
      async saveConfig() {
        return project
      },
      async saveCredential() {
        return project
      },
      async testCredentials() {
        checks += 1
        return check
      },
      async readiness() {
        return { ready: true, reasons: [] }
      },
    },
    token: 'credentials-token',
  })
  servers.push(server)

  const response = await fetch(
    `${new URL(server.url).origin}/api/credentials/test`,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer credentials-token' },
    },
  )

  expect(response.status).toBe(200)
  expect(studioCredentialCheckSchema.parse(await response.json())).toEqual(
    check,
  )
  expect(checks).toBe(1)
})
