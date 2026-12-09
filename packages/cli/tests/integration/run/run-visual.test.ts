import packageManifest from '../../../package.json'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openTestRunStore } from '@pickle-spec/runner'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createStudioVisualBaselineGateway } from '../../../src/studio/studio-visual-baselines'

let workspace: string
let pickleCommand: string
let project: string

/** 4×4 PNG screenshots served by the fake browser. */
const screens = {
  white:
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFElEQVR42mP8DwQMSICJAQ0QFgAABl0EBO+zbqYAAAAASUVORK5CYII=',
  black:
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFUlEQVR42mNkYGD4z4AEmBjQAGEBAEEUAQcVTnpUAAAAAElFTkSuQmCC',
}

const extensions = `
const screens = ${JSON.stringify(screens)}

export default {
  webAutomationFactory: {
    async launch() {
      return {
        async openContext() {
          return {
            async navigate() {},
            async observe() { throw new Error('a visual step must not call the model') },
            async act() { throw new Error('a visual step must not call the model') },
            async verify() { throw new Error('a visual step must not call the model') },
            async executeInstruction() { return { success: true } },
            async captureVisual() {
              return {
                kind: 'captured',
                png: Uint8Array.fromBase64(screens[process.env.PICKLE_TEST_SCREEN]),
                environment: { deviceScaleFactor: 1, browser: 'Chromium 151', platform: 'Linux' },
                stable: true,
              }
            },
            async readIsolationState() { return { cookieCount: 0, storageKeyCount: 0 } },
            async screenshot() { return new Uint8Array() },
            async close() {},
          }
        },
        async close() {},
      }
    },
  },
}
`

const baseline = 'features/checkout.feature-snapshots/checkout-web.png'

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-run-visual-'))
  const packageDirectory = resolve(import.meta.dir, '../../..')
  pickleCommand = join(workspace, 'node_modules', '.bin', 'pickle')
  await mkdir(join(workspace, 'node_modules', '.bin'), { recursive: true })
  await symlink(
    resolve(packageDirectory, packageManifest.bin.pickle),
    pickleCommand,
  )
  project = join(workspace, 'project')
  await mkdir(join(project, 'features'), { recursive: true })
  await Bun.write(
    join(project, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      executionTargetProfile: { id: 'web' },
      web: { baseUrl: 'https://example.test' },
    }),
  )
  await Bun.write(join(project, 'pickle.extensions.ts'), extensions)
  await Bun.write(
    join(project, 'features/checkout.feature'),
    `@pickle:id:specvisualaaaaaa @pickle:state:active
Feature: Checkout
  @pickle:id:scnvisualbbbbbb
  Scenario: Checkout looks right
    Given I am on "/checkout"
    Then the page matches the "checkout" screenshot
`,
  )
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

function run(screen: keyof typeof screens, ...flags: string[]) {
  const result = Bun.spawnSync({
    cmd: [pickleCommand, 'run', '--reporter', 'ndjson', ...flags],
    cwd: project,
    env: {
      ...Bun.env,
      CI: 'true',
      PICKLE_CACHE_ROOT: join(workspace, 'cache'),
      PICKLE_TEST_SCREEN: screen,
    },
  })
  const records = result.stdout
    .toString()
    .trim()
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line))
  const record = records.at(-1)
  const visualStep = record?.result?.attempts?.at(-1)?.steps?.[1]
  return {
    exitCode: result.exitCode,
    stderr: result.stderr.toString(),
    visualStep,
  }
}

test('pickle run compares, records, accepts, and skips visual baselines', async () => {
  const missing = run('white')
  expect(missing.exitCode).toBe(1)
  expect(missing.visualStep).toMatchObject({
    state: 'failed',
    visual: { outcome: 'missing-baseline', baseline },
  })
  expect(await Bun.file(join(project, baseline)).exists()).toBe(false)

  // Studio's accept writes the run's own actual screenshot after review.
  const [missingRun] = await openTestRunStore({ root: project }).list()
  await expect(
    createStudioVisualBaselineGateway(project).accept({
      runId: missingRun?.id ?? '',
      specificationUri: 'features/checkout.feature',
      scenarioId: 'scnvisualbbbbbb',
      profileId: 'web',
      attempt: 1,
      stepIndex: 1,
      confirmed: true,
    }),
  ).resolves.toMatchObject({ baseline })
  const accepted = run('white')
  expect(accepted.exitCode).toBe(0)
  expect(accepted.visualStep?.visual?.outcome).toBe('matched')
  await rm(join(project, baseline))

  const recorded = run('white', '--update-snapshots')
  expect(recorded.stderr).toBe('')
  expect(recorded.exitCode).toBe(0)
  expect(recorded.visualStep?.visual?.outcome).toBe('created')
  expect(await Bun.file(join(project, baseline)).exists()).toBe(true)

  const matched = run('white')
  expect(matched.exitCode).toBe(0)
  expect(matched.visualStep?.visual).toMatchObject({
    outcome: 'matched',
    differentPixels: 0,
  })

  const changed = run('black')
  expect(changed.exitCode).toBe(1)
  expect(changed.visualStep?.visual).toMatchObject({
    outcome: 'different',
    differentPixels: 16,
    totalPixels: 16,
  })

  const ignored = run('black', '--ignore-snapshots')
  expect(ignored.exitCode).toBe(0)
  expect(ignored.visualStep?.visual?.outcome).toBe('ignored')

  const conflicting = run('white', '--update-snapshots', '--ignore-snapshots')
  expect(conflicting.exitCode).toBe(2)
  expect(conflicting.stderr).toContain(
    "option '--update-snapshots' cannot be used with option '--ignore-snapshots'",
  )
}, 120_000)
