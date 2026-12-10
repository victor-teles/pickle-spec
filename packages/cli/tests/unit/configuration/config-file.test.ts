import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import {
  loadConfig,
  migrateLegacyWebConfiguration,
  updateConfigFile,
} from '../../../src/configuration/config'
import {
  configFileName,
  configModule,
  readConfigFile,
  writeConfigFile,
} from '../../support/config-file'

const directories: string[] = []
const configSource = join(
  import.meta.dirname,
  '../../../src/configuration/config.ts',
)

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function projectDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'pickle-config-file-'))
  directories.push(root)
  return root
}

test('loads the default export of pickle.config.ts', async () => {
  const root = await projectDirectory()
  await Bun.write(
    join(root, configFileName),
    `import type { PickleConfig } from '@pickle-spec/cli'

// The checkout application.
export default {
  schemaVersion: 1,
  projectId: 'shop-app',
} satisfies PickleConfig
`,
  )

  expect(await loadConfig(undefined, root)).toMatchObject({
    schemaVersion: 1,
    projectId: 'shop-app',
  })
})

test('loads pickle.config.mjs and a config wrapped in defineConfig', async () => {
  const root = await projectDirectory()
  await Bun.write(
    join(root, 'pickle.config.mjs'),
    `import { defineConfig } from ${JSON.stringify(configSource)}

export default defineConfig({ schemaVersion: 1, projectId: 'shop-mjs' })
`,
  )

  expect(await loadConfig(undefined, root)).toMatchObject({
    projectId: 'shop-mjs',
  })
})

test('prefers pickle.config.ts over pickle.config.js', async () => {
  const root = await projectDirectory()
  await Bun.write(
    join(root, 'pickle.config.js'),
    configModule({ schemaVersion: 1, projectId: 'from-js' }),
  )
  await writeConfigFile(root, { schemaVersion: 1, projectId: 'from-ts' })

  expect((await loadConfig(undefined, root)).projectId).toBe('from-ts')
})

test('refuses a project that only has pickle.config.jsonc', async () => {
  const root = await projectDirectory()
  await Bun.write(join(root, 'pickle.config.jsonc'), '{ "schemaVersion": 1 }')

  await expect(loadConfig(undefined, root)).rejects.toThrow(
    'pickle.config.jsonc is no longer supported',
  )
})

test('refuses a --config path to a .jsonc file', async () => {
  const root = await projectDirectory()
  await Bun.write(join(root, 'foo.jsonc'), '{ "schemaVersion": 1 }')

  await expect(loadConfig('foo.jsonc', root)).rejects.toThrow(
    'foo.jsonc is no longer supported',
  )
})

test('reads a changed configuration file again', async () => {
  const root = await projectDirectory()
  await writeConfigFile(root, { schemaVersion: 1, projectId: 'first-id' })
  expect((await loadConfig(undefined, root)).projectId).toBe('first-id')

  await writeConfigFile(root, { schemaVersion: 1, projectId: 'second-id' })

  expect((await loadConfig(undefined, root)).projectId).toBe('second-id')
})

test('refuses to change a value computed by code and leaves the file unchanged', async () => {
  const root = await projectDirectory()
  const source = `export default {
  schemaVersion: 1,
  executionTargetProfiles: {
    web: {
      adapter: 'web',
      web: { baseUrl: process.env.PICKLE_TEST_UNSET_BASE_URL ?? 'http://a.test' },
    },
  },
}
`
  const path = join(root, configFileName)
  await Bun.write(path, source)

  await expect(
    updateConfigFile({
      root,
      update: (config) => ({
        ...config,
        executionTargetProfiles: {
          web: { adapter: 'web', web: { baseUrl: 'http://b.test' } },
        },
      }),
    }),
  ).rejects.toThrow(
    'executionTargetProfiles.web.web.baseUrl in pickle.config.ts is computed by code',
  )

  expect(await Bun.file(path).text()).toBe(source)
})

test('moves a legacy top-level web block into executionTargetProfiles and keeps comments', async () => {
  const root = await projectDirectory()
  const path = join(root, configFileName)
  await Bun.write(
    path,
    `export default {
  // Keep this note about the project.
  schemaVersion: 1,
  /* The application under test. */
  web: { baseUrl: 'http://localhost:3000' },
}
`,
  )

  await migrateLegacyWebConfiguration(undefined, root)

  const source = await Bun.file(path).text()
  expect(source).toContain('// Keep this note about the project.')
  expect(source).toContain('/* The application under test. */')
  expect(await readConfigFile(path)).toEqual({
    schemaVersion: 1,
    executionTargetProfiles: {
      web: { adapter: 'web', web: { baseUrl: 'http://localhost:3000' } },
    },
  })
})
