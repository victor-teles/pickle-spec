import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import packageManifest from '../../../package.json'
import { requiredValue } from '../../../src/required-value'

const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')

interface RegistryState {
  requests: string[]
  answer: () => Response
}

/**
 * `pickle doctor` against a local registry stub. The project uses a custom
 * adapter, so doctor's own checks pass without a browser, model key, or
 * application, and the stub is the only server doctor could reach.
 */
describe('pickle doctor update check', () => {
  const registry: RegistryState = { requests: [], answer: () => new Response() }
  let server: ReturnType<typeof Bun.serve>
  let workspace: string
  let project: string

  beforeAll(async () => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        registry.requests.push(new URL(request.url).pathname)
        return registry.answer()
      },
    })
    workspace = await mkdtemp(join(tmpdir(), 'pickle-doctor-update-'))
    project = join(workspace, 'project')
    await mkdir(join(project, 'features'), { recursive: true })
    await Bun.write(
      join(project, 'pickle.config.jsonc'),
      JSON.stringify({
        schemaVersion: 1,
        specifications: 'features/**/*.feature',
        executionTargetProfile: { id: 'custom' },
      }),
    )
    await Bun.write(
      join(project, 'pickle.extensions.ts'),
      'export default { adapter: { async openSession() { throw new Error("unused") } } }\n',
    )
    await Bun.write(
      join(project, 'features/example.feature'),
      `@pickle:id:specupdatecheck00 @pickle:state:active
Feature: Example
  @pickle:id:scnupdatecheck000
  Scenario: Validate project
    Then validation succeeds
`,
    )
    await Bun.write(join(project, 'bun.lock'), '')
  })

  beforeEach(() => {
    registry.requests = []
  })

  afterAll(async () => {
    await server.stop(true)
    await rm(workspace, { recursive: true, force: true })
  })

  async function doctor(...flags: string[]) {
    const child = Bun.spawn({
      cmd: [requiredValue(Bun.which('bun')), pickleCliPath, 'doctor', ...flags],
      cwd: project,
      env: {
        ...Bun.env,
        NO_COLOR: '1',
        npm_config_registry: `http://127.0.0.1:${server.port}/`,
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

  test('makes no registry request without --check-updates and exits as before', async () => {
    registry.answer = () => Response.json({ 'dist-tags': { latest: '99.0.0' } })

    const result = await doctor()

    expect(registry.requests).toEqual([])
    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout.split('\n')[0]).toBe(
      `Pickle Spec CLI ${packageManifest.version} · Bun ${Bun.version} · ${process.platform} ${process.arch}`,
    )
    expect(result.stdout).toContain(
      'Automatic environment checks are not available for this profile.',
    )
    expect(result.stdout).not.toContain('Update check')
    expect(result.stdout).not.toContain('99.0.0')
  })

  test('warns about a newer release from the configured registry and still exits 0', async () => {
    registry.answer = () => Response.json({ 'dist-tags': { latest: '99.0.0' } })

    const result = await doctor('--check-updates')

    expect(registry.requests).toEqual(['/@pickle-spec%2fcli'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      `! Pickle Spec CLI 99.0.0 is available (installed ${packageManifest.version}).`,
    )
    expect(result.stdout).toContain(
      '  Upgrade: bun add --dev @pickle-spec/cli@99.0.0',
    )
    expect(result.stdout).toContain('CHANGELOG.md')
  })

  test('skips the check on a registry error without changing the exit code', async () => {
    registry.answer = () => new Response('unavailable', { status: 503 })

    const result = await doctor('--check-updates')

    expect(registry.requests).toHaveLength(1)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('○ Update check skipped')
    expect(result.stdout).toContain(
      `  Could not check for a newer release: the registry answered HTTP 503 (127.0.0.1:${server.port}).`,
    )
  })
})
