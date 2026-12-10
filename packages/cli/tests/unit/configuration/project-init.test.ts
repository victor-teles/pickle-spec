import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { loadConfig } from '../../../src/configuration/config'
import { initializeProject } from '../../../src/configuration/project-init'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function projectDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pickle-init-'))
  directories.push(directory)
  return directory
}

async function initialize(
  cwd: string,
  options: Parameters<typeof initializeProject>[0] = {},
): Promise<string[]> {
  const messages: string[] = []
  await initializeProject({
    cwd,
    yes: true,
    model: 'anthropic/claude-sonnet-4-6',
    fetchPage: async () => '',
    report: (message) => messages.push(message),
    ...options,
  })
  return messages
}

test('creates a runnable web project from the detected dev server', async () => {
  const cwd = await projectDirectory()
  await Bun.write(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { dev: 'vite' } }),
  )
  await Bun.write(join(cwd, 'bun.lock'), '')
  await Bun.write(join(cwd, '.gitignore'), 'node_modules')
  const fetched: string[] = []

  const messages = await initialize(cwd, {
    fetchPage: async (url) => {
      fetched.push(url)
      return '<title>Shop</title><h1 class="hero">Fresh &amp; <em>crisp</em></h1>'
    },
  })

  expect(fetched).toEqual(['http://localhost:5173'])
  const config = await loadConfig(undefined, cwd)
  expect(config.projectId).toMatch(/^pickle-init-[a-z0-9-]+-[a-f0-9]{8}$/)
  expect(config.applicationRevision).toBeUndefined()
  expect(config.server).toEqual({
    command: 'bun run dev',
    url: 'http://localhost:5173',
    reuseExisting: true,
  })
  expect(config.executionTargetProfiles).toEqual({
    web: {
      adapter: 'web',
      web: {
        baseUrl: 'http://localhost:5173',
        browser: { modelName: 'anthropic/claude-sonnet-4-6' },
      },
    },
  })
  expect(await Bun.file(join(cwd, 'features/example.feature')).text()).toBe(
    `@pickle:state:active
Feature: Home page

  Scenario: Visitor opens the home page
    Given I am on the home page
    Then "Fresh & crisp" should be visible
`,
  )
  expect(await Bun.file(join(cwd, '.env.example')).text()).toBe(
    'ANTHROPIC_API_KEY=\n',
  )
  expect(await Bun.file(join(cwd, '.gitignore')).text()).toBe(
    'node_modules\n.env\n',
  )
  expect(await Bun.file(join(cwd, 'pickle.extensions.ts')).exists()).toBe(false)
  expect(messages).toContain('Created pickle.config.ts')
  const source = await Bun.file(join(cwd, 'pickle.config.ts')).text()
  expect(
    source.startsWith("import type { PickleConfig } from '@pickle-spec/cli'\n"),
  ).toBe(true)
  expect(source).toContain("modelName: 'anthropic/claude-sonnet-4-6'")
  expect(source.endsWith('} satisfies PickleConfig\n')).toBe(true)
  expect(messages.at(-2)).toMatch(/^ {2}\d\. pickle run$/)
  expect(messages.at(-1)).toMatch(/^ {2}\d\. pickle studio$/)
})

test('uses an explicit URL without starting a dev server', async () => {
  const cwd = await projectDirectory()
  await Bun.write(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { dev: 'next dev' } }),
  )

  await initialize(cwd, { url: 'https://staging.example.test' })

  const config = await loadConfig(undefined, cwd)
  expect(config.server).toBeUndefined()
  expect(config.executionTargetProfiles?.web?.web?.baseUrl).toBe(
    'https://staging.example.test',
  )
})

test('asks for an assertion edit when the application is not reachable', async () => {
  const cwd = await projectDirectory()

  const messages = await initialize(cwd)

  expect(
    await Bun.file(join(cwd, 'features/example.feature')).text(),
  ).toContain(
    '# Replace the quoted text with something your home page always shows.',
  )
  expect(messages).toContain(
    '  1. Edit features/example.feature: http://localhost:3000 was not reachable, so replace "Welcome" with text your page shows.',
  )
})

test('keeps existing files and Specifications', async () => {
  const cwd = await projectDirectory()
  await mkdir(join(cwd, 'features'))
  await Bun.write(join(cwd, 'features/existing.feature'), 'Feature: Existing\n')
  await Bun.write(
    join(cwd, 'pickle.config.ts'),
    'export default { schemaVersion: 1 }\n',
  )
  await Bun.write(join(cwd, '.gitignore'), '.env\n')

  const messages = await initialize(cwd)

  expect(messages).toContain('Skipped pickle.config.ts: file already exists')
  expect(messages).toContain(
    'Skipped features/example.feature: Specifications already exist',
  )
  expect(await Bun.file(join(cwd, 'pickle.config.ts')).text()).toBe(
    'export default { schemaVersion: 1 }\n',
  )
  expect(await Bun.file(join(cwd, '.gitignore')).text()).toBe('.env\n')
})

test('creates a custom adapter project on request', async () => {
  const cwd = await projectDirectory()

  const messages = await initialize(cwd, { adapter: 'custom' })

  const config = await loadConfig(undefined, cwd)
  expect(config.executionTargetProfiles).toEqual({
    custom: { adapter: 'custom' },
  })
  expect(await Bun.file(join(cwd, 'pickle.extensions.ts')).exists()).toBe(true)
  expect(messages).toContain(
    '  1. Implement the adapter in pickle.extensions.ts',
  )
})

test('generates a different project id for every new project', async () => {
  const first = await projectDirectory()
  const second = await projectDirectory()
  await initialize(first, { adapter: 'custom' })
  await initialize(second, { adapter: 'custom' })

  const firstId = (await loadConfig(undefined, first)).projectId
  const secondId = (await loadConfig(undefined, second)).projectId
  expect(firstId).toBeDefined()
  expect(firstId).not.toBe(secondId)
})

test('refuses a project that still has pickle.config.jsonc', async () => {
  const cwd = await projectDirectory()
  await Bun.write(join(cwd, 'pickle.config.jsonc'), '{ "schemaVersion": 1 }')

  await expect(initialize(cwd)).rejects.toThrow(
    'pickle.config.jsonc is no longer supported',
  )
  expect(await Bun.file(join(cwd, 'pickle.config.ts')).exists()).toBe(false)
})

test('keeps an existing pickle.config.js instead of adding a .ts file', async () => {
  const cwd = await projectDirectory()
  await Bun.write(
    join(cwd, 'pickle.config.js'),
    "export default { schemaVersion: 1, specifications: 'specs/**/*.feature' }\n",
  )

  const messages = await initialize(cwd)

  expect(messages).toContain('Skipped pickle.config.js: file already exists')
  expect(await Bun.file(join(cwd, 'pickle.config.ts')).exists()).toBe(false)
})
