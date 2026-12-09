import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  testRunManifestSchema,
  type TestRunManifest,
} from '@pickle-spec/runner'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { z } from 'zod'
import packageManifest from '../../../package.json'

const token = 'ghs_integration_canary_token'

const specifications = {
  'features/checkout.feature': `Feature: Checkout
  Scenario: Pay by card
    When I pay by card
    Then the purchase succeeds

  Scenario: Pay with a declined card
    When I pay with a declined card
    Then the purchase fails

  @ignore
  Scenario: Pay by invoice
    When I pay by invoice
    Then the purchase succeeds`,
  'features/search.feature': `Feature: Search
  Scenario: Find a product
    When I search for shoes
    Then the purchase succeeds

  Scenario: Filter products
    When I filter by size
    Then the purchase succeeds`,
  'features/account.feature': `Feature: Account
  Scenario: Sign in
    When I sign in
    Then the purchase succeeds

  Scenario: Sign out
    When I sign out
    Then the purchase succeeds`,
}

// Fails only the step "Then the purchase fails", so the failing Scenario is
// the same in every run regardless of shard or session order.
const extensions = `
const adapter = {
  async openSession() {
    return {
      async executeStep(step) {
        return {
          state: step.text === 'the purchase fails' ? 'failed' : 'passed',
          resolvedActions: [{ description: step.text }],
          message:
            step.text === 'the purchase fails'
              ? 'Card declined for ' + (process.env.GITHUB_TOKEN ?? 'nobody')
              : undefined,
        }
      },
      async close() {},
    }
  },
}

export default { adapter, adapters: { custom: adapter } }
`

const mergedRunSchema = z.object({
  kind: z.literal('merged-run'),
  id: z.string(),
  mergedFrom: z.array(z.string()),
  results: z.number(),
})

function identities(manifest: TestRunManifest): string[] {
  return manifest.results
    .map(
      (result) =>
        `${result.scenario.id ?? result.scenario.name}@${result.executionTargetProfile.id}`,
    )
    .toSorted()
}
function stateCounts(manifest: TestRunManifest) {
  const counts: Record<string, number> = {}
  for (const result of manifest.results) {
    counts[result.state] = (counts[result.state] ?? 0) + 1
  }
  return counts
}
describe('CI reporting', () => {
  let workspace: string
  let project: string
  let pickleCommand: string

  function pickle(args: string[], env: Record<string, string>) {
    const result = Bun.spawnSync({
      cmd: [pickleCommand, ...args],
      cwd: project,
      env: { ...Bun.env, ...env },
    })
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }

  // Async so a Bun.serve stub in this process can answer the command.
  async function pickleAsync(args: string[], env: Record<string, string>) {
    const child = Bun.spawn({
      cmd: [pickleCommand, ...args],
      cwd: project,
      env: { ...Bun.env, ...env },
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

  async function manifestAt(path: string): Promise<TestRunManifest> {
    return testRunManifestSchema.parse(
      await Bun.file(join(project, path)).json(),
    )
  }

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'pickle-ci-reporting-'))
    project = join(workspace, 'project')
    pickleCommand = join(workspace, 'node_modules', '.bin', 'pickle')
    await mkdir(join(workspace, 'node_modules', '.bin'), { recursive: true })
    await symlink(
      resolve(import.meta.dir, '../../..', packageManifest.bin.pickle),
      pickleCommand,
    )
    for (const [path, source] of Object.entries(specifications)) {
      await Bun.write(join(project, path), source)
    }
    await Bun.write(
      join(project, 'pickle.config.jsonc'),
      JSON.stringify({
        schemaVersion: 1,
        specifications: 'features/**/*.feature',
        executionTargetProfiles: { deterministic: { adapter: 'custom' } },
      }),
    )
    await Bun.write(join(project, 'pickle.extensions.ts'), extensions)
  })

  afterAll(async () => {
    await rm(workspace, { recursive: true, force: true })
  })

  test('merging three shard archives gives the unsharded results', async () => {
    const home = (name: string) => join(workspace, 'homes', name)
    const unsharded = pickle(
      [
        'run',
        '--output',
        'json=out/all.json',
        '--output',
        'markdown=out/all.md',
      ],
      { PICKLE_HOME: home('full') },
    )
    expect(unsharded.exitCode).toBe(1)

    for (const index of [1, 2, 3]) {
      const shard = pickle(
        [
          'run',
          '--shard',
          `${index}/3`,
          '--output',
          `archive=out/shard-${index}.json`,
          '--output',
          `json=out/shard-${index}-run.json`,
        ],
        { PICKLE_HOME: home(`shard-${index}`) },
      )
      expect([0, 1]).toContain(shard.exitCode)
      expect((await manifestAt(`out/shard-${index}-run.json`)).shard).toEqual({
        index,
        total: 3,
      })
    }

    const merge = pickle(
      [
        'merge',
        'out/shard-1.json',
        'out/shard-2.json',
        'out/shard-3.json',
        '--output',
        'json=out/merged.json',
        '--output',
        'markdown=out/merged.md',
      ],
      { PICKLE_HOME: home('merge') },
    )
    expect(merge.stderr).toContain('OUTPUT succeeded json=')
    expect(merge.exitCode).toBe(0)

    const all = await manifestAt('out/all.json')
    const merged = await manifestAt('out/merged.json')
    const shardIds = await Promise.all(
      [1, 2, 3].map(
        async (index) => (await manifestAt(`out/shard-${index}-run.json`)).id,
      ),
    )
    const printed = mergedRunSchema.parse(JSON.parse(merge.stdout.trim()))
    expect(printed).toMatchObject({ id: merged.id, mergedFrom: shardIds })
    expect(merged.results).toHaveLength(all.results.length)
    expect(merged.results).toHaveLength(7)
    expect(stateCounts(merged)).toEqual(stateCounts(all))
    expect(stateCounts(all)).toEqual({ passed: 5, failed: 1, skipped: 1 })
    expect(identities(merged)).toEqual(identities(all))
    expect(merged.state).toBe(all.state)
    expect(merged.mergedFrom).toEqual(shardIds)
    expect(await Bun.file(join(project, 'out/merged.md')).text()).toContain(
      'Merged from 3 Test runs',
    )

    const exported = pickle(
      ['export', merged.id, '--output', 'html=out/merged.html'],
      { PICKLE_HOME: home('merge') },
    )
    expect(exported.exitCode).toBe(0)
    expect(await Bun.file(join(project, 'out/merged.html')).text()).toContain(
      '<!DOCTYPE html>',
    )

    const twice = pickle(
      ['merge', 'out/shard-1.json', 'out/shard-1.json', 'out/shard-2.json'],
      { PICKLE_HOME: home('merge-twice') },
    )
    expect(twice.exitCode).toBe(2)
    expect(twice.stderr).toContain('duplicate-archive')

    const missing = pickle(['merge', 'out/shard-1.json', 'out/shard-2.json'], {
      PICKLE_HOME: home('merge-missing'),
    })
    expect(missing.exitCode).toBe(2)
    expect(missing.stderr).toContain('Shard 3 of 3 is missing (missing-shard)')
  })

  test('reports a failing run to a stub GitHub API with one comment per key', async () => {
    const pickleHome = join(workspace, 'homes', 'report')
    const failing = pickle(['run'], {
      PICKLE_HOME: pickleHome,
      GITHUB_TOKEN: token,
    })
    expect(failing.exitCode).toBe(1)

    const requests: { method: string; path: string; authorization: string }[] =
      []
    let stored: { id: number; body: string } | undefined
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        requests.push({
          method: request.method,
          path: url.pathname,
          authorization: request.headers.get('authorization') ?? '',
        })
        const html_url = 'https://github.com/acme/app/pull/42#issuecomment-1'
        if (request.method === 'GET') {
          return Response.json(stored ? [{ ...stored, html_url }] : [])
        }
        const { body } = z
          .object({ body: z.string() })
          .parse(await request.json())
        stored = { id: 1, body }
        return Response.json(
          { ...stored, html_url },
          { status: request.method === 'POST' ? 201 : 200 },
        )
      },
    })
    try {
      const summaryPath = join(workspace, 'step-summary.md')
      const eventPath = join(workspace, 'event.json')
      await Bun.write(summaryPath, 'Earlier step output\n')
      await Bun.write(
        eventPath,
        JSON.stringify({
          pull_request: {
            number: 42,
            head: { repo: { full_name: 'acme/app' } },
          },
          repository: { full_name: 'acme/app' },
        }),
      )
      const env = {
        PICKLE_HOME: pickleHome,
        GITHUB_ACTIONS: 'true',
        GITHUB_API_URL: server.url.href,
        GITHUB_TOKEN: token,
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_STEP_SUMMARY: summaryPath,
        GITHUB_REPOSITORY: 'acme/app',
        GITHUB_WORKFLOW: 'CI',
        GITHUB_JOB: 'specifications',
        GITHUB_RUN_ID: '7',
      }

      const first = await pickleAsync(['report', 'github', '--comment'], env)
      expect(first.stderr).toContain('GITHUB comment created')
      expect(first.exitCode).toBe(0)
      const second = await pickleAsync(['report', 'github', '--comment'], env)
      expect(second.stderr).toContain('GITHUB comment updated')
      expect(second.exitCode).toBe(0)

      expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
        'GET /repos/acme/app/issues/42/comments',
        'POST /repos/acme/app/issues/42/comments',
        'GET /repos/acme/app/issues/42/comments',
        'PATCH /repos/acme/app/issues/comments/1',
      ])
      expect(
        requests.every(
          ({ authorization }) => authorization === `Bearer ${token}`,
        ),
      ).toBe(true)
      const summary = await Bun.file(summaryPath).text()
      expect(
        summary.startsWith('Earlier step output\n## Pickle Spec: failed'),
      ).toBe(true)
      expect(summary.split('## Pickle Spec: failed')).toHaveLength(3)
      expect(stored?.body).toMatch(
        /^<!-- pickle-spec-report:CI\/specifications -->\n## Pickle Spec: failed/,
      )
      const written = [
        summary,
        stored?.body ?? '',
        first.stdout,
        first.stderr,
        second.stdout,
        second.stderr,
      ].join('\n')
      expect(written).toContain('Card declined for')
      expect(written).not.toContain(token)
    } finally {
      await server.stop(true)
    }
  })
})
