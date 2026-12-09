import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  finalScenarioAttempt,
  openTestRunStore,
  resolveLocalProjectStorage,
  type TestRunManifest,
} from '@pickle-spec/runner'
import { startStudio, type StudioServer } from '@pickle-spec/studio'
import type { WebAuthoringRequest } from '@pickle-spec/web'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { z } from 'zod'
import { studioAuthoringGateway } from '../../../src/authoring/studio-authoring'
import { loadConfig } from '../../../src/configuration/config'
import { readExplorationFindings } from '../../../src/explore/exploration-history'
import { acquireExplorationLock } from '../../../src/explore/exploration-lock'
import { findingConfirmationRunOptions } from '../../../src/explore/finding-confirmation'
import { startProjectRun } from '../../../src/run/execute-run'
import {
  studioExplorationGateway,
  studioProjectRunOptions,
} from '../../../src/studio/studio-command'
import { fakeFactory, shop } from './shop-fixture'

/**
 * Evidence for `pickle explore` against the planted-bug shop: adding the
 * notebook twice shows "1 item" in the cart (see shop-fixture.ts).
 */

const proposedSpecification = `@pickle:id:speccartcount0000 @pickle:state:draft
Feature: Cart count
  @pickle:id:scncarttwice00000
  Scenario: Adding the notebook twice counts two items
    Given I am on "/"
    When I click the Add to cart button for the notebook
    And I click the Add to cart button for the notebook
    And I click the cart link
    Then the cart shows "2 items"
`

const existingFeature = `@pickle:id:specshop000000000 @pickle:state:active
Feature: Shop
  @pickle:id:scnshopopen000000
  Scenario: Open the shop
    Given I am on "/"
`

const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')

interface Project {
  root: string
  pickleHome: string
  keychain: string
  shopUrl: string
}

const directories: string[] = []
const shopState = { fixed: false }
let server: ReturnType<typeof shop>
let project: Project
let previousHome: string | undefined
let previousShopUrl: string | undefined
let previousModelKey: string | undefined
const studios: StudioServer[] = []

async function tempDirectory(name: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), `${name}-`))
  directories.push(directory)
  return directory
}

async function writeConfig(root: string, baseUrl: string): Promise<void> {
  await Bun.write(
    join(root, 'pickle.config.jsonc'),
    JSON.stringify({
      schemaVersion: 1,
      specifications: 'features/**/*.feature',
      applicationRevision: 'shop-1',
      executionTargetProfiles: {
        web: {
          adapter: 'web',
          web: {
            baseUrl,
            browser: { modelName: 'anthropic/claude-sonnet-4-6' },
          },
        },
      },
    }),
  )
}

async function createProject(baseUrl: string): Promise<Project> {
  const root = await tempDirectory('pickle-explore-project')
  const pickleHome = await tempDirectory('pickle-explore-home')
  const keychain = await tempDirectory('pickle-explore-keychain')
  await mkdir(join(root, 'features'))
  await writeConfig(root, baseUrl)
  await Bun.write(join(root, 'features/shop.feature'), existingFeature)
  await Bun.write(join(root, 'pickle.extensions.ts'), fakeFactory)
  return { root, pickleHome, keychain, shopUrl: baseUrl }
}

async function runPickle(
  target: Project,
  args: readonly string[],
  extraEnv: Record<string, string> = {},
) {
  const bunPath = Bun.which('bun')
  if (!bunPath) throw new Error('Bun executable missing')
  const child = Bun.spawn({
    cmd: [bunPath, pickleCliPath, ...args],
    cwd: target.root,
    env: {
      ...Bun.env,
      CI: 'true',
      PICKLE_HOME: target.pickleHome,
      PICKLE_CACHE_ROOT: target.pickleHome,
      PICKLE_KEYCHAIN_DIR: target.keychain,
      PICKLE_EXPLORE_SHOP_URL: target.shopUrl,
      ...extraEnv,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

async function featureFiles(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  for (const name of (await readdir(join(root, 'features'))).toSorted()) {
    files[name] = await Bun.file(join(root, 'features', name)).text()
  }
  return files
}

/** Runs the confirmation the way Studio's run gateway does for `confirmFinding`. */
async function confirm(
  runId: string,
  source: string,
): Promise<TestRunManifest> {
  const config = await loadConfig(undefined, project.root)
  const started = await startProjectRun({
    root: project.root,
    config,
    options: await studioProjectRunOptions(
      project.root,
      { open: false },
      {
        confirmFinding: {
          runId,
          findingId: 'f1',
          uri: 'features/cart-count.feature',
          source,
        },
      },
    ),
  })
  return (await started.done).manifest
}

const previewSchema = z.object({ source: z.string(), diff: z.string() })

/**
 * Studio with the CLI's exploration gateway and the built-in Specification
 * author; the author's model is a fake that returns a fixed proposal.
 */
async function shopStudio() {
  const instructions: string[] = []
  const config = await loadConfig(undefined, project.root)
  const studioServer = await startStudio({
    project: {
      name: 'Shop',
      root: project.root,
      profiles: ['web'],
      suites: [],
      specifications: [],
    },
    specificationGlobs: 'features/**/*.feature',
    authoring: studioAuthoringGateway({
      root: project.root,
      config,
      extensions: {},
      loadConfig: () => loadConfig(undefined, project.root),
      createModel: () => ({
        async generate(request: WebAuthoringRequest) {
          instructions.push(request.instruction)
          return proposedSpecification
        },
      }),
    }),
    explorations: studioExplorationGateway(project.root),
    open: false,
    port: 0,
  })
  studios.push(studioServer)
  const origin = new URL(studioServer.url).origin
  return {
    instructions,
    request(
      path: string,
      method: string,
      body?: { uri: string; source?: string; create?: boolean },
    ) {
      return fetch(new URL(path, origin), {
        method,
        headers: {
          authorization: `Bearer ${studioServer.token}`,
          'content-type': 'application/json',
          origin,
        },
        body: body ? JSON.stringify(body) : undefined,
      })
    },
  }
}

beforeAll(async () => {
  server = shop(shopState)
  project = await createProject(`http://127.0.0.1:${server.port}`)
  // The in-process confirmation runs share the subprocess's run storage.
  previousHome = process.env.PICKLE_HOME
  previousShopUrl = process.env.PICKLE_EXPLORE_SHOP_URL
  previousModelKey = process.env.ANTHROPIC_API_KEY
  process.env.PICKLE_HOME = project.pickleHome
  process.env.PICKLE_EXPLORE_SHOP_URL = project.shopUrl
  // A placeholder so the built-in author starts; its model is a fake.
  process.env.ANTHROPIC_API_KEY = 'test-model-key'
})

afterAll(async () => {
  for (const studio of studios) studio.stop()
  void server.stop(true)
  if (previousModelKey === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = previousModelKey
  if (previousHome === undefined) delete process.env.PICKLE_HOME
  else process.env.PICKLE_HOME = previousHome
  if (previousShopUrl === undefined) delete process.env.PICKLE_EXPLORE_SHOP_URL
  else process.env.PICKLE_EXPLORE_SHOP_URL = previousShopUrl
  await Promise.all(
    directories.map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe('pickle explore', () => {
  let explorationRunId = ''
  let proposal = ''

  test('records a finding for the planted bug as an exploration run and writes nothing', async () => {
    const before = await featureFiles(project.root)
    const explored = await runPickle(project, [
      'explore',
      'Buy a notebook',
      '--max-steps',
      '8',
    ])
    expect(explored.stderr).toBe('')
    expect(explored.exitCode).toBe(0)
    expect(explored.stdout).toContain(
      'Cart shows 1 item after adding the notebook twice',
    )
    expect(explored.stdout).toContain('Findings        1 (unconfirmed)')
    expect(explored.stdout).toContain('Nothing was written to the project.')
    expect(await featureFiles(project.root)).toEqual(before)

    const runs = await openTestRunStore({ root: project.root }).list()
    expect(runs).toHaveLength(1)
    const [summary] = runs
    expect(summary?.exploration).toEqual({ role: 'explore' })
    explorationRunId = summary?.id ?? ''
    expect(explored.stdout).toContain(explorationRunId)

    const exploration = await readExplorationFindings(
      project.root,
      explorationRunId,
    )
    expect(exploration?.profileId).toBe('web')
    expect(exploration?.confirmations).toEqual([])
    expect(exploration?.record).toMatchObject({
      goal: 'Buy a notebook',
      stopReason: 'agent-done',
      findings: [
        {
          id: 'f1',
          severity: 'high',
          expected: 'The cart shows "2 items"',
          actual: 'The cart shows "1 item"',
          url: `${project.shopUrl}/cart`,
          stepsToReproduce: [
            'Open /',
            'Click the Add to cart button for the notebook',
            'Click the Add to cart button for the notebook',
            'Open the cart',
          ],
        },
      ],
    })

    const storage = resolveLocalProjectStorage(project.root, project.pickleHome)
    const manifest = await Bun.file(
      join(storage.runsDirectory, explorationRunId, 'manifest.json'),
    ).json()
    const [result] = manifest.results
    const attempt = finalScenarioAttempt(result)
    const finding = exploration?.record.findings[0]
    const screenshot = attempt.steps[finding?.stepIndex ?? -1]?.artifacts?.find(
      (artifact: { kind: string }) => artifact.kind === 'screenshot',
    )
    expect(screenshot?.path).toBeTruthy()
    expect(await Bun.file(screenshot?.path ?? '').exists()).toBe(true)
    expect(attempt.inferenceCount).toBeGreaterThan(0)
  })

  test('Studio proposes a Specification for the finding and writes nothing', async () => {
    const before = await featureFiles(project.root)
    const studio = await shopStudio()

    const read = await studio.request(
      `/api/explorations/${explorationRunId}`,
      'GET',
    )
    expect(read.status).toBe(200)
    const exploration = await read.json()
    expect(exploration.record.findings[0].title).toBe(
      'Cart shows 1 item after adding the notebook twice',
    )
    expect(exploration.confirmations).toEqual([])

    const proposed = await studio.request(
      `/api/explorations/${explorationRunId}/findings/f1/propose`,
      'POST',
      { uri: 'features/cart-count.feature' },
    )
    expect(proposed.status).toBe(200)
    const preview = previewSchema.parse(await proposed.json())
    expect(preview.source).toContain('Feature: Cart count')
    expect(preview.source).toContain('@pickle:state:draft')
    expect(preview.diff).toContain('+Feature: Cart count')
    proposal = preview.source

    expect(studio.instructions).toHaveLength(1)
    expect(studio.instructions[0]).toContain(
      'Problem (high): Cart shows 1 item after adding the notebook twice',
    )
    expect(studio.instructions[0]).toContain(
      '3. Click the Add to cart button for the notebook',
    )
    expect(studio.instructions[0]).toContain(
      'must fail while the problem exists',
    )

    const unknown = await studio.request(
      `/api/explorations/${explorationRunId}/findings/f9/propose`,
      'POST',
      { uri: 'features/other.feature' },
    )
    expect(unknown.status).toBe(404)
    expect(await featureFiles(project.root)).toEqual(before)
  })

  test('confirms the finding when the unsaved proposal fails, and writes nothing', async () => {
    const before = await featureFiles(project.root)
    const manifest = await confirm(explorationRunId, proposal)
    expect(manifest.exploration).toEqual({
      role: 'confirm',
      runId: explorationRunId,
      findingId: 'f1',
    })
    expect(manifest.state).toBe('failed')
    // The failure is the planted bug, not a gap in the fixture.
    const failedStep = manifest.results
      .flatMap((result) => finalScenarioAttempt(result).steps)
      .find((step) => step.state === 'failed')
    expect(failedStep?.step.text).toBe('the cart shows "2 items"')
    expect(failedStep?.message).toContain('1 item')
    expect(manifest.results.map((result) => result.specification.uri)).toEqual([
      'features/cart-count.feature',
    ])
    expect(await featureFiles(project.root)).toEqual(before)

    const exploration = await readExplorationFindings(
      project.root,
      explorationRunId,
    )
    expect(exploration?.confirmations).toEqual([
      { findingId: 'f1', runId: manifest.id, status: 'confirmed' },
    ])
  })

  test('reports not reproduced once the bug is fixed', async () => {
    shopState.fixed = true
    try {
      const manifest = await confirm(explorationRunId, proposal)
      expect(manifest.state).toBe('passed')
      const exploration = await readExplorationFindings(
        project.root,
        explorationRunId,
      )
      expect(exploration?.confirmations).toEqual([
        { findingId: 'f1', runId: manifest.id, status: 'not-reproduced' },
      ])
    } finally {
      shopState.fixed = false
    }
  })

  test('refuses confirmation of unknown findings and paths outside the project', async () => {
    await expect(
      findingConfirmationRunOptions(project.root, {
        runId: explorationRunId,
        findingId: 'f9',
        uri: 'features/x.feature',
        source: proposal,
      }),
    ).rejects.toThrow('Finding f9 was not found')
    await expect(
      findingConfirmationRunOptions(project.root, {
        runId: explorationRunId,
        findingId: 'f1',
        uri: '../outside.feature',
        source: proposedSpecification,
      }),
    ).rejects.toThrow('inside the project')
  })

  test('accepting the proposal in Studio is the only step that writes it', async () => {
    expect(Object.keys(await featureFiles(project.root))).toEqual([
      'shop.feature',
    ])
    const studio = await shopStudio()
    const status = await studio.request(
      `/api/explorations/${explorationRunId}`,
      'GET',
    )
    expect((await status.json()).confirmations).toEqual([
      expect.objectContaining({ findingId: 'f1', status: 'not-reproduced' }),
    ])

    const accepted = await studio.request('/api/documents', 'PUT', {
      uri: 'features/cart-count.feature',
      source: proposal,
      create: true,
    })
    expect(accepted.status).toBe(200)
    expect(Object.keys(await featureFiles(project.root))).toEqual([
      'cart-count.feature',
      'shop.feature',
    ])
    expect(
      await Bun.file(join(project.root, 'features/cart-count.feature')).text(),
    ).toBe(proposal)

    // The saved Specification reproduces the bug in a normal run.
    const run = await runPickle(project, ['run', '--state', 'draft'])
    expect(run.exitCode).toBe(1)
    const failed = (await openTestRunStore({ root: project.root }).list()).find(
      (summary) => !summary.exploration && summary.state === 'failed',
    )
    expect(failed?.specificationUris).toEqual(['features/cart-count.feature'])
  })

  test('refuses a non-local base URL with exit 2 and creates no run', async () => {
    const remote = await createProject('https://shop.example.com')
    const refused = await runPickle(remote, ['explore'])
    expect(refused.exitCode).toBe(2)
    expect(refused.stderr).toContain('not a local address')
    expect(refused.stderr).toContain('--allow-remote')
    const storage = resolveLocalProjectStorage(remote.root, remote.pickleHome)
    expect(
      await Bun.file(join(storage.runsDirectory, 'index.sqlite')).exists(),
    ).toBe(false)
  })
})

async function git(root: string, ...args: string[]): Promise<void> {
  const child = Bun.spawn({
    cmd: [
      'git',
      '-c',
      'user.name=Pickle Test',
      '-c',
      'user.email=pickle@example.test',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    cwd: root,
    stdout: 'ignore',
    stderr: 'pipe',
  })
  const [exitCode, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ])
  if (exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
}

/**
 * A fresh project whose runs share this file's Pickle home, so in-process
 * readers (which use PICKLE_HOME) see the subprocess's runs.
 */
async function sharedHomeProject(baseUrl: string): Promise<Project> {
  return { ...(await createProject(baseUrl)), pickleHome: project.pickleHome }
}

async function runFiles(target: Project, runId: string): Promise<string> {
  const directory = join(
    resolveLocalProjectStorage(target.root, target.pickleHome).runsDirectory,
    runId,
  )
  const [manifest, events] = await Promise.all([
    Bun.file(join(directory, 'manifest.json')).text(),
    Bun.file(join(directory, 'events.ndjson')).text(),
  ])
  return `${manifest}\n${events}`
}

describe('pickle explore --changed-since', () => {
  test('passes changed file names to the explorer as a hint and records only the ref and count', async () => {
    const target = await sharedHomeProject(project.shopUrl)
    await git(target.root, 'init', '--quiet')
    await git(target.root, 'add', '.')
    await git(target.root, 'commit', '--quiet', '-m', 'shop')
    await Bun.write(
      join(target.root, 'src/cart.ts'),
      'export const count = 1\n',
    )
    await Bun.write(join(target.root, 'src/checkout.ts'), 'export {}\n')
    const requestLog = join(
      await tempDirectory('pickle-explore-log'),
      'turn.json',
    )

    const explored = await runPickle(
      target,
      [
        'explore',
        'Buy a notebook',
        '--max-steps',
        '8',
        '--changed-since',
        'HEAD',
      ],
      { PICKLE_EXPLORE_REQUEST_LOG: requestLog },
    )
    expect(explored.stderr).toBe('')
    expect(explored.exitCode).toBe(0)
    expect(explored.stdout).toContain(
      'Focus hint      2 changed paths since HEAD',
    )
    const turn = await Bun.file(requestLog).json()
    expect(turn.focusPaths).toEqual(['src/cart.ts', 'src/checkout.ts'])

    const [summary] = await openTestRunStore({ root: target.root }).list()
    const exploration = await readExplorationFindings(
      target.root,
      summary?.id ?? '',
    )
    expect(exploration?.record.changedSince).toEqual({
      ref: 'HEAD',
      pathCount: 2,
    })
    expect(exploration?.record.findings).toHaveLength(1)
    // The paths reached the model only; the run records none of them.
    const persisted = await runFiles(target, summary?.id ?? '')
    expect(persisted).not.toContain('src/cart.ts')
    expect(persisted).not.toContain('src/checkout.ts')
  })

  test('exits 2 for an unknown ref, an option-like ref, and a project outside git', async () => {
    const target = await sharedHomeProject(project.shopUrl)
    await git(target.root, 'init', '--quiet')
    await git(target.root, 'add', '.')
    await git(target.root, 'commit', '--quiet', '-m', 'shop')

    const unknown = await runPickle(target, [
      'explore',
      '--changed-since',
      'no-such-branch',
    ])
    expect(unknown.exitCode).toBe(2)
    expect(unknown.stderr).toContain('does not name a commit')

    const optionLike = await runPickle(target, [
      'explore',
      '--changed-since=--output=/tmp/pickle',
    ])
    expect(optionLike.exitCode).toBe(2)
    expect(optionLike.stderr).toContain('looks like an option')

    const outside = await sharedHomeProject(project.shopUrl)
    const notGit = await runPickle(outside, [
      'explore',
      '--changed-since',
      'main',
    ])
    expect(notGit.exitCode).toBe(2)
    expect(notGit.stderr).toContain('needs a git repository')

    for (const refused of [target, outside]) {
      const storage = resolveLocalProjectStorage(
        refused.root,
        refused.pickleHome,
      )
      expect(
        await Bun.file(join(storage.runsDirectory, 'index.sqlite')).exists(),
      ).toBe(false)
    }
  })
})

/** Studio with the CLI's exploration gateway able to start explorations. */
async function exploringStudio(target: Project) {
  const activeRuns = new Map<string, AbortController>()
  const studioServer = await startStudio({
    project: {
      name: 'Shop',
      root: target.root,
      profiles: ['web'],
      suites: [],
      specifications: [],
    },
    specificationGlobs: 'features/**/*.feature',
    explorations: studioExplorationGateway(target.root, {
      loadConfig: () => loadConfig(undefined, target.root),
      activeRuns,
    }),
    open: false,
    port: 0,
  })
  studios.push(studioServer)
  const origin = new URL(studioServer.url).origin
  return {
    activeRuns,
    start(body: Record<string, string | number | boolean>) {
      return fetch(new URL('/api/explorations', origin), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${studioServer.token}`,
          'content-type': 'application/json',
          origin,
        },
        body: JSON.stringify(body),
      })
    },
  }
}

async function finishedRun(root: string, runId: string) {
  for (let poll = 0; poll < 200; poll += 1) {
    const summary = (await openTestRunStore({ root }).list()).find(
      (run) => run.id === runId,
    )
    if (summary?.finishedAt) return summary
    await Bun.sleep(50)
  }
  throw new Error(`Exploration run ${runId} did not finish`)
}

describe('starting an exploration from Studio', () => {
  const start = {
    confirm: true,
    goal: 'Buy a notebook',
    maxSteps: 8,
    timeoutMs: 60_000,
  }

  test('runs the CLI code path behind a confirmation and persists the finding', async () => {
    const target = await sharedHomeProject(project.shopUrl)
    const before = await featureFiles(target.root)
    const studio = await exploringStudio(target)

    const { confirm: _confirm, ...unconfirmed } = start
    const refused = await studio.start(unconfirmed)
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain('calls the model')
    expect(await openTestRunStore({ root: target.root }).list()).toEqual([])

    const response = await studio.start(start)
    expect(response.status).toBe(200)
    const { id } = z.object({ id: z.string() }).parse(await response.json())
    // Cancel goes through the same map as Test runs started from Studio.
    expect(studio.activeRuns.has(id)).toBe(true)
    const summary = await finishedRun(target.root, id)
    expect(summary.exploration).toEqual({ role: 'explore' })
    expect(summary.state).toBe('passed')
    const exploration = await readExplorationFindings(target.root, id)
    expect(exploration?.record).toMatchObject({
      goal: 'Buy a notebook',
      stopReason: 'agent-done',
      maxSteps: 8,
      findings: [
        {
          id: 'f1',
          severity: 'high',
          title: 'Cart shows 1 item after adding the notebook twice',
        },
      ],
    })
    expect(await featureFiles(target.root)).toEqual(before)
    for (let poll = 0; poll < 50 && studio.activeRuns.size > 0; poll += 1) {
      await Bun.sleep(20)
    }
    expect(studio.activeRuns.size).toBe(0)
  })

  test('refuses a second exploration while one holds the project slot', async () => {
    const target = await sharedHomeProject(project.shopUrl)
    const studio = await exploringStudio(target)
    const held = await acquireExplorationLock(target.root)
    expect(held).toBeDefined()
    try {
      const busy = await studio.start(start)
      expect(busy.status).toBe(409)
      expect(await busy.text()).toContain('Another exploration is running')
      expect(await openTestRunStore({ root: target.root }).list()).toEqual([])
    } finally {
      await held?.release()
    }
    const freed = await studio.start(start)
    expect(freed.status).toBe(200)
    const { id } = z.object({ id: z.string() }).parse(await freed.json())
    await finishedRun(target.root, id)
  })

  test('refuses a non-local base URL with no override', async () => {
    const target = await sharedHomeProject('https://shop.example.com')
    const studio = await exploringStudio(target)
    const remote = await studio.start(start)
    expect(remote.status).toBe(403)
    expect(await remote.text()).toContain('not a local address')
    const overridden = await studio.start({ ...start, allowRemote: true })
    expect(overridden.status).toBe(400)
    expect(await openTestRunStore({ root: target.root }).list()).toEqual([])
  })
})
