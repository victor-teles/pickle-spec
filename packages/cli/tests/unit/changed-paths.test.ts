import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  ChangedSinceError,
  resolveChangedPaths,
  resolveProjectChangedPaths,
  validateChangedSinceRef,
} from '../../src/changed-paths'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pickle-changed-since-'))
  directories.push(directory)
  return directory
}

async function git(root: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn({
    cmd: [
      'git',
      '-c',
      'user.name=Pickle Test',
      '-c',
      'user.email=pickle@example.test',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'init.defaultBranch=main',
      ...args,
    ],
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  if (exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
  return stdout.trim()
}

async function write(root: string, path: string, text = path): Promise<void> {
  await mkdir(join(root, path, '..'), { recursive: true })
  await Bun.write(join(root, path), `${text}\n`)
}

/** A repository with `main` at the base commit and a feature commit on top. */
async function repository(): Promise<string> {
  const root = await tempDirectory()
  await git(root, 'init', '--quiet')
  await write(root, 'README.md')
  await write(root, 'src/cart.ts')
  await write(root, '.gitignore', 'dist/')
  await git(root, 'add', '.')
  await git(root, 'commit', '--quiet', '-m', 'base')
  await git(root, 'tag', 'base')
  await write(root, 'src/cart.ts', 'export const count = 2')
  await write(root, 'src/checkout/pay.ts')
  await git(root, 'add', '.')
  await git(root, 'commit', '--quiet', '-m', 'feature')
  return root
}

describe('resolveChangedPaths', () => {
  test('lists committed changes since the merge base of the ref and HEAD', async () => {
    const root = await repository()
    expect(await resolveChangedPaths(root, 'base')).toEqual({
      ref: 'base',
      paths: ['src/cart.ts', 'src/checkout/pay.ts'],
      total: 2,
    })
    expect(await resolveChangedPaths(root, 'HEAD~1')).toMatchObject({
      paths: ['src/cart.ts', 'src/checkout/pay.ts'],
    })
    expect(await resolveChangedPaths(root, 'HEAD')).toEqual({
      ref: 'HEAD',
      paths: [],
      total: 0,
    })
  })

  test('adds staged, unstaged, and untracked files, but not ignored ones', async () => {
    const root = await repository()
    await write(root, 'README.md', 'edited')
    await write(root, 'src/staged.ts')
    await git(root, 'add', 'src/staged.ts')
    await write(root, 'notes/new.md')
    await write(root, 'dist/bundle.js')
    expect((await resolveChangedPaths(root, 'HEAD')).paths).toEqual([
      'README.md',
      'notes/new.md',
      'src/staged.ts',
    ])
    expect((await resolveChangedPaths(root, 'base')).paths).toEqual([
      'README.md',
      'notes/new.md',
      'src/cart.ts',
      'src/checkout/pay.ts',
      'src/staged.ts',
    ])
  })

  test('names paths relative to the repository root from a project subdirectory', async () => {
    const root = await repository()
    await write(root, 'app/pickle.config.ts', 'export default {}\n')
    await write(root, 'app/features/new.feature')
    const changed = await resolveChangedPaths(join(root, 'app'), 'base')
    expect(changed.paths).toContain('app/features/new.feature')
    expect(changed.paths).toContain('src/cart.ts')
  })

  test('caps paths at the given limit and reports the full count', async () => {
    const root = await repository()
    for (let index = 0; index < 60; index += 1) {
      await write(root, `pages/page-${String(index).padStart(2, '0')}.tsx`)
    }
    expect((await resolveChangedPaths(root, 'HEAD')).paths).toHaveLength(60)
    const changed = await resolveChangedPaths(root, 'HEAD', 50)
    expect(changed.total).toBe(60)
    expect(changed.paths).toHaveLength(50)
    expect(changed.paths[0]).toBe('pages/page-00.tsx')
    expect(changed.paths.at(-1)).toBe('pages/page-49.tsx')
    expect((await resolveChangedPaths(root, 'HEAD', 3)).paths).toHaveLength(3)
  })

  test('refuses an unknown ref, a non-git project, and option-like refs', async () => {
    const root = await repository()
    await expect(resolveChangedPaths(root, 'no-such-branch')).rejects.toThrow(
      ChangedSinceError,
    )
    await expect(resolveChangedPaths(root, 'no-such-branch')).rejects.toThrow(
      'does not name a commit',
    )
    const plain = await tempDirectory()
    await expect(resolveChangedPaths(plain, 'main')).rejects.toThrow(
      'needs a git repository',
    )
    for (const ref of ['--output=/tmp/x', '-p', '  -x']) {
      await expect(resolveChangedPaths(root, ref)).rejects.toThrow(
        'looks like an option',
      )
    }
    for (const ref of [
      '',
      '   ',
      'main branch',
      'main\nHEAD',
      'x'.repeat(300),
    ]) {
      expect(() => validateChangedSinceRef(ref)).toThrow(ChangedSinceError)
    }
  })
})

describe('resolveProjectChangedPaths', () => {
  test('names paths relative to the project directory', async () => {
    const root = await repository()
    await write(root, 'app/pickle.config.ts', 'export default {}\n')
    await write(root, 'app/features/new.feature')
    const changed = await resolveProjectChangedPaths(join(root, 'app'), 'base')
    expect(changed.paths).toEqual([
      'features/new.feature',
      'pickle.config.ts',
      '../src/cart.ts',
      '../src/checkout/pay.ts',
    ])
    expect(changed.total).toBe(4)
  })
})
