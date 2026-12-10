import packageManifest from '../../../package.json'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openTestRunStore } from '@pickle-spec/runner'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { configFileName, writeConfigFile } from '../../support/config-file'

let workspace: string
let pickleCommand: string

type WatchProcess = {
  child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>
  output: () => string
  done: Promise<[number, string]>
}

const extensions = `
const gateDirectory = process.env.PICKLE_TEST_GATE_DIRECTORY

export default {
  adapter: {
    async openSession() {
      return {
        async executeStep(step, signal) {
          if (step.text.startsWith('gate ')) {
            const gateName = step.text.slice('gate '.length)
            await Bun.write(\`\${gateDirectory}/\${gateName}.started\`, '')
            while (!(await Bun.file(\`\${gateDirectory}/\${gateName}.release\`).exists())) {
              if (signal?.aborted) {
                throw new DOMException('Scenario cancelled', 'AbortError')
              }
              await Bun.sleep(5)
            }
          }
          return { state: 'passed', resolvedActions: [] }
        },
        async close() {},
      }
    },
  },
}
`

function specification(letter: string, step: string): string {
  const id = letter.repeat(12)
  return `@pickle:id:spec${id} @pickle:state:active
Feature: Specification ${letter.toUpperCase()}
  @pickle:id:scn${id}
  Scenario: Scenario ${letter.toUpperCase()}
    Then ${step}
`
}

async function createProject(name: string): Promise<string> {
  const project = join(workspace, name)
  await mkdir(join(project, 'features'), { recursive: true })
  await mkdir(join(project, 'gates'), { recursive: true })
  await writeConfigFile(project, {
    schemaVersion: 1,
    specifications: 'features/**/*.feature',
    executionTargetProfile: { id: 'deterministic' },
  })
  await Bun.write(join(project, 'pickle.extensions.ts'), extensions)
  return project
}

function startWatch(project: string): WatchProcess {
  const child = Bun.spawn({
    cmd: [pickleCommand, 'run', '--watch'],
    cwd: project,
    env: {
      ...Bun.env,
      CI: 'true',
      PICKLE_TEST_GATE_DIRECTORY: join(project, 'gates'),
    },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const chunks: string[] = []
  const decoder = new TextDecoder()
  const stdout = (async () => {
    for await (const chunk of child.stdout) {
      chunks.push(decoder.decode(chunk, { stream: true }))
    }
  })()
  const stderr = new Response(child.stderr).text()
  return {
    child,
    output: () => chunks.join(''),
    done: Promise.all([child.exited, stderr, stdout]).then(
      ([exitCode, errors]) => [exitCode, errors],
    ),
  }
}

async function waitUntil(
  description: string,
  condition: () => boolean | Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!(await condition())) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${description}`)
    }
    await Bun.sleep(10)
  }
}

function waitForOutput(watch: WatchProcess, expected: string): Promise<void> {
  return waitUntil(`output ${expected}:\n${watch.output()}`, () =>
    watch.output().includes(expected),
  )
}

function cycleOutput(output: string, cycle: number): string {
  const start = output.indexOf(`WATCH cycle ${cycle}:`)
  const end = output.indexOf(`WATCH cycle ${cycle + 1}:`)
  return output.slice(start, end === -1 ? undefined : end)
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'pickle-run-watch-'))
  const packageDirectory = resolve(import.meta.dir, '../../..')
  pickleCommand = join(workspace, 'node_modules', '.bin', 'pickle')
  await mkdir(join(workspace, 'node_modules', '.bin'), { recursive: true })
  await symlink(
    resolve(packageDirectory, packageManifest.bin.pickle),
    pickleCommand,
  )
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

test('reruns only the changed Specification, the full selection on configuration change, and stops on Ctrl-C', async () => {
  const project = await createProject('changed-file')
  await Bun.write(join(project, 'features/a.feature'), specification('a', 'a'))
  await Bun.write(join(project, 'features/b.feature'), specification('b', 'b'))
  const watch = startWatch(project)

  await waitForOutput(watch, 'WATCH cycle 1 passed · 2 passed (2)')
  await Bun.write(
    join(project, 'features/b.feature'),
    specification('b', 'b changed'),
  )
  await waitForOutput(watch, 'WATCH cycle 2 passed')
  const second = cycleOutput(watch.output(), 2)
  expect(second).toContain(
    'WATCH cycle 2: features/b.feature changed; running its Scenarios',
  )
  expect(second).toContain('features/b.feature > Scenario B')
  expect(second).not.toContain('features/a.feature')
  expect(second).toContain('1 passed (1)')

  const runId = /WATCH cycle 2 passed .* Test run (\S+)/.exec(
    watch.output(),
  )?.[1]
  expect(runId).toBeDefined()
  const persisted = await openTestRunStore({ root: project }).open(runId ?? '')
  const manifest = await persisted.materialize({ finished: false })
  expect(manifest.results.map((result) => result.scenario.name)).toEqual([
    'Scenario B',
  ])

  const configuration = Bun.file(join(project, configFileName))
  await Bun.write(configuration, `${await configuration.text()}\n`)
  await waitForOutput(watch, 'WATCH cycle 3 passed · 2 passed (2)')
  expect(cycleOutput(watch.output(), 3)).toContain(
    `${configFileName} changed; running the full selection`,
  )

  watch.child.kill('SIGINT')
  const [exitCode, stderr] = await watch.done
  expect(stderr).toBe('')
  expect(exitCode).toBe(0)
  expect(watch.output()).toContain('WATCH stopped')
  expect(watch.output()).not.toContain('WATCH cycle 4')
})

test('debounces saves during an active run into one rerun and cancels the active run on Ctrl-C', async () => {
  const project = await createProject('no-overlap')
  const gates = join(project, 'gates')
  await Bun.write(
    join(project, 'features/a.feature'),
    specification('a', 'gate first'),
  )
  await Bun.write(join(project, 'features/b.feature'), specification('b', 'b'))
  const watch = startWatch(project)

  await waitUntil('the initial run to block', () =>
    Bun.file(join(gates, 'first.started')).exists(),
  )
  await Bun.write(join(project, 'features/a.feature'), specification('a', 'a2'))
  await Bun.write(join(project, 'features/a.feature'), specification('a', 'a3'))
  await Bun.sleep(400)
  await Bun.write(join(project, 'features/b.feature'), specification('b', 'b2'))
  await Bun.sleep(400)
  expect(watch.output()).not.toContain('WATCH cycle 2')

  await Bun.write(join(gates, 'first.release'), '')
  await waitForOutput(watch, 'WATCH cycle 2 passed · 2 passed (2)')
  expect(watch.output()).toContain(
    'WATCH cycle 2: features/a.feature, features/b.feature changed; running their Scenarios',
  )
  await Bun.sleep(500)
  expect(watch.output()).not.toContain('WATCH cycle 3')

  await Bun.write(
    join(project, 'features/a.feature'),
    specification('a', 'gate held'),
  )
  await waitUntil('the third cycle to block', () =>
    Bun.file(join(gates, 'held.started')).exists(),
  )
  watch.child.kill('SIGINT')
  const [exitCode] = await watch.done
  expect(exitCode).toBe(130)
  expect(watch.output()).toContain('WATCH stopped')
  expect(watch.output()).not.toContain('WATCH cycle 3 passed')
})
