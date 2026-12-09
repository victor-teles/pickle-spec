import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  type TestResult,
  type TestRunManifest,
  testRunManifestSchema,
} from '@pickle-spec/runner'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { requiredValue } from '../../../src/required-value'

const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')

/**
 * `pickle run` change-aware selection and flake controls against a git
 * repository with a custom adapter. `PICKLE_TEST_SCRIPT` maps a Scenario name
 * to the outcomes of its next executions; anything unscripted passes.
 */
const extensionsSource = `
const script = JSON.parse(process.env.PICKLE_TEST_SCRIPT ?? '{}')

export default {
  adapter: {
    async openSession(input) {
      return {
        async executeStep() {
          const outcomes = script[input.scenario.name] ?? []
          const state = outcomes.shift() ?? 'passed'
          return state === 'passed'
            ? { state, resolvedActions: [] }
            : { state, resolvedActions: [], message: input.scenario.name + ' broke' }
        },
        async close() {},
      }
    },
  },
}
`

const cartFeature = `@pickle:id:speccartchanged0 @pickle:state:active
Feature: Cart
  @pickle:id:scnadditemchang
  Scenario: Add item
    Then the cart has one item

  @pickle:id:scnremoveitemch
  Scenario: Remove item
    Then the cart is empty
`

const searchFeature = `@pickle:id:specsearchchange @pickle:state:active
Feature: Search
  @pickle:id:scnsearchchanged
  Scenario: Search
    Then results are listed
`

const config = {
  schemaVersion: 1,
  specifications: 'features/**/*.feature',
  executionTargetProfile: { id: 'deterministic' },
}

let workspace: string
let pickleHome: string

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-change-aware-'))
  pickleHome = join(workspace, 'pickle-home')
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

async function git(cwd: string, ...args: string[]): Promise<void> {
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
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if ((await child.exited) !== 0) {
    throw new Error(await new Response(child.stderr).text())
  }
}

/** A committed project tagged `base`, with its own run storage. */
async function createProject(name: string): Promise<string> {
  const project = join(workspace, name)
  await Bun.write(
    join(project, 'pickle.config.jsonc'),
    JSON.stringify(config, null, 2),
  )
  await Bun.write(join(project, 'pickle.extensions.ts'), extensionsSource)
  await Bun.write(join(project, 'features/cart.feature'), cartFeature)
  await Bun.write(join(project, 'features/search.feature'), searchFeature)
  await git(project, 'init', '--quiet')
  await git(project, 'add', '.')
  await git(project, 'commit', '--quiet', '-m', 'base')
  await git(project, 'tag', 'base')
  return project
}

function projectName(project: string): string {
  return requiredValue(project.split('/').at(-1))
}

async function pickle(
  project: string,
  args: string[],
  script: Record<string, string[]> = {},
) {
  const child = Bun.spawn({
    cmd: [requiredValue(Bun.which('bun')), pickleCliPath, 'run', ...args],
    cwd: project,
    env: {
      ...Bun.env,
      CI: 'true',
      NO_COLOR: '1',
      PICKLE_HOME: join(pickleHome, projectName(project)),
      PICKLE_TEST_SCRIPT: JSON.stringify(script),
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

async function runCount(project: string): Promise<number> {
  const projects = join(pickleHome, projectName(project), 'projects')
  if (!(await exists(projects))) return 0
  let count = 0
  for (const directory of await readdir(projects)) {
    const runs = join(projects, directory, 'runs')
    if (await exists(runs)) count += (await readdir(runs)).length
  }
  return count
}

async function exists(path: string): Promise<boolean> {
  try {
    await readdir(path)
    return true
  } catch {
    return false
  }
}

async function exported(path: string): Promise<TestRunManifest> {
  return testRunManifestSchema.parse(await Bun.file(path).json())
}

function resultNamed(manifest: TestRunManifest, name: string): TestResult {
  return requiredValue(
    manifest.results.find((result) => result.scenario.name === name),
  )
}

describe('pickle run --changed-since', () => {
  let project: string

  beforeAll(async () => {
    project = await createProject('changed-since')
  })

  test('runs nothing and creates no Test run when no Specification changed', async () => {
    await Bun.write(join(project, 'README.md'), 'application notes')

    const result = await pickle(project, ['--changed-since', 'base'])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain(
      'CHANGED no Specification changed since base; nothing to run.',
    )
    expect(await runCount(project)).toBe(0)
  })

  test('selects only the changed Specification and says why', async () => {
    await Bun.write(
      join(project, 'features/search.feature'),
      searchFeature.replace('results are listed', 'the results are listed'),
    )
    const output = join(project, 'changed.json')

    const result = await pickle(project, [
      '--changed-since',
      'base',
      '--output',
      `json=${output}`,
    ])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain(
      'CHANGED features/search.feature (changed since base)',
    )
    expect(result.stderr).not.toContain('features/cart.feature')
    expect(
      (await exported(output)).results.map(({ scenario }) => scenario.name),
    ).toEqual(['Search'])
    expect(await runCount(project)).toBe(1)
    await git(project, 'checkout', '--', 'features/search.feature')
  })

  test('selects every Specification when the configuration changed', async () => {
    await Bun.write(
      join(project, 'pickle.config.jsonc'),
      JSON.stringify({ ...config, concurrency: 1 }, null, 2),
    )
    const output = join(project, 'config.json')

    const result = await pickle(project, [
      '--changed-since',
      'base',
      '--output',
      `json=${output}`,
    ])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain(
      'CHANGED pickle.config.jsonc (configuration changed since base): selecting every Specification',
    )
    expect((await exported(output)).results).toHaveLength(3)
    await git(project, 'checkout', '--', 'pickle.config.jsonc')
  })

  test('refuses a ref that names no commit with exit 2', async () => {
    const result = await pickle(project, ['--changed-since', 'no-such-ref'])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain(
      '--changed-since "no-such-ref" does not name a commit in this repository.',
    )
  })
})

describe('pickle run --last-failed', () => {
  let project: string

  beforeAll(async () => {
    project = await createProject('last-failed')
  })

  test('explains that there is no previous Test run with exit 2', async () => {
    const result = await pickle(project, ['--last-failed'])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain(
      '--last-failed found no finished Test run in this project. Run pickle run first.',
    )
  })

  test('reruns the failures of the latest Test run, then has nothing left', async () => {
    const first = await pickle(project, [], { 'Remove item': ['failed'] })
    expect(first.exitCode).toBe(1)
    const output = join(project, 'last-failed.json')

    const rerun = await pickle(project, [
      '--last-failed',
      '--output',
      `json=${output}`,
    ])

    expect(rerun.exitCode).toBe(0)
    expect(rerun.stderr).toMatch(
      /LAST FAILED rerunning 1 failure from Test run \S+/,
    )
    const manifest = await exported(output)
    expect(manifest.results.map(({ scenario }) => scenario.name)).toEqual([
      'Remove item',
    ])
    expect(manifest.sourceRunId).toBeDefined()

    const again = await pickle(project, ['--last-failed'])
    expect(again.exitCode).toBe(0)
    expect(again.stderr).toContain(
      `LAST FAILED Test run ${manifest.id} has no failures; nothing to rerun.`,
    )
  })

  test('rejects --last-failed with --rerun with exit 2', async () => {
    const result = await pickle(project, ['--last-failed', '--rerun', 'run-1'])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain(
      "option '--last-failed' cannot be used with option '--rerun <id>'",
    )
  })
})

describe('pickle run flake controls', () => {
  let project: string

  beforeAll(async () => {
    project = await createProject('flake-controls')
  })

  test('--max-failures skips the Scenarios after the limit with the reason', async () => {
    const output = join(project, 'max-failures.json')

    const result = await pickle(
      project,
      ['--max-failures', '1', '--output', `json=${output}`],
      { 'Add item': ['failed'] },
    )

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain(
      'skipped: Not run: the Test run reached its failure limit (1).',
    )
    const manifest = await exported(output)
    expect(
      manifest.results.map(({ scenario, state }) => [scenario.name, state]),
    ).toEqual([
      ['Add item', 'failed'],
      ['Remove item', 'skipped'],
      ['Search', 'skipped'],
    ])
  })

  test('--repeat-each repeats every Scenario and marks differing outcomes flaky', async () => {
    const output = join(project, 'repeat-each.json')

    const result = await pickle(
      project,
      ['--repeat-each', '3', '--output', `json=${output}`],
      { Search: ['passed', 'failed'] },
    )

    expect(result.exitCode).toBe(1)
    const manifest = await exported(output)
    const addItem = resultNamed(manifest, 'Add item')
    expect(addItem.state).toBe('passed')
    expect(addItem.attempts.map(({ repetition }) => repetition)).toEqual([
      1, 2, 3,
    ])
    const search = resultNamed(manifest, 'Search')
    expect(search.state).toBe('failed')
    expect(search.flaky).toBe(true)
    expect(
      search.attempts.map(({ repetition, state }) => [repetition, state]),
    ).toEqual([
      [1, 'passed'],
      [2, 'failed'],
    ])
    expect(result.stdout).toContain('flaky, 2 attempts')
  })
})
