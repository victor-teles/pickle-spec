import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { requiredValue } from '../../../src/required-value'

const pickleCliPath = resolve(import.meta.dir, '../../../src/cli.ts')

/**
 * `pickle upgrade` against a project that declares the CLI with an npm
 * lockfile. A stub `npm` first on `PATH` records its arguments, so run mode
 * never touches a real package manager or the network.
 */
describe('pickle upgrade', () => {
  let workspace: string
  let project: string
  let stubs: string
  let stubLog: string
  const manifest = JSON.stringify({
    name: 'app',
    devDependencies: { '@pickle-spec/cli': '^1.0.0' },
  })

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'pickle-upgrade-'))
    project = join(workspace, 'project')
    stubs = join(workspace, 'bin')
    stubLog = join(workspace, 'npm.log')
    await Bun.write(join(project, 'package.json'), manifest)
    await Bun.write(join(project, 'package-lock.json'), '{}')
    await mkdir(stubs, { recursive: true })
    await Bun.write(
      join(stubs, 'npm'),
      `#!/bin/sh\necho "$(pwd) $*" >> "${stubLog}"\nexit "\${PICKLE_TEST_NPM_EXIT:-0}"\n`,
    )
    await chmod(join(stubs, 'npm'), 0o755)
  })

  afterAll(async () => {
    await rm(workspace, { recursive: true, force: true })
  })

  async function upgrade(cwd: string, args: string[], npmExit = 0) {
    await rm(stubLog, { force: true })
    const child = Bun.spawn({
      cmd: [requiredValue(Bun.which('bun')), pickleCliPath, 'upgrade', ...args],
      cwd,
      env: {
        ...Bun.env,
        NO_COLOR: '1',
        PATH: `${stubs}:${Bun.env.PATH ?? ''}`,
        PICKLE_TEST_NPM_EXIT: String(npmExit),
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    const log = (await Bun.file(stubLog).exists())
      ? await Bun.file(stubLog).text()
      : ''
    return { exitCode, stdout, stderr, log }
  }

  test('prints the upgrade command and changes nothing by default', async () => {
    const result = await upgrade(project, [])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      'is a dev dependency in package.json (npm).',
    )
    expect(result.stdout).toContain(
      '  npm install --save-dev @pickle-spec/cli@latest',
    )
    expect(result.stdout).toContain(
      'Run pickle upgrade --run to run this command.',
    )
    expect(result.log).toBe('')
    expect(await Bun.file(join(project, 'package.json')).text()).toBe(manifest)
  })

  test('runs the package manager in the declaring project with --run', async () => {
    const result = await upgrade(project, ['--run'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      'Running: npm install --save-dev @pickle-spec/cli@latest',
    )
    expect(result.log.trim()).toMatch(
      /\/project install --save-dev @pickle-spec\/cli@latest$/,
    )
  })

  test('exits 1 when the package manager fails', async () => {
    const result = await upgrade(project, ['--run'], 3)

    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain(
      'ERROR npm exited with code 3; the CLI was not upgraded.',
    )
  })

  test('refuses --run when the installation is unknown', async () => {
    const elsewhere = join(workspace, 'elsewhere')
    await mkdir(elsewhere, { recursive: true })

    const printed = await upgrade(elsewhere, [])
    expect(printed.exitCode).toBe(0)
    expect(printed.stdout).toContain(
      'is not declared in a package.json in this directory or above',
    )

    const refused = await upgrade(elsewhere, ['--run'])
    expect(refused.exitCode).toBe(2)
    expect(refused.stderr).toContain('pickle upgrade --run cannot continue.')
    expect(refused.log).toBe('')
  })
})
