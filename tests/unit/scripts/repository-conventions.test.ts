import { existsSync } from 'node:fs'
import { lstat, readdir, readlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'

const repositoryRoot = resolve(import.meta.dir, '../../..')
const studioSource = resolve(repositoryRoot, 'packages/studio/src')

/** Root instructions hold only what lints and tests cannot check. */
const rootInstructionByteBudget = 1500

const packageManifestSchema = z.object({
  scripts: z.record(z.string(), z.string()).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
})

async function readManifest(path: string) {
  return packageManifestSchema.parse(
    await Bun.file(resolve(repositoryRoot, path)).json(),
  )
}

function trackedFiles(): string[] {
  const result = Bun.spawnSync(['git', 'ls-files'], { cwd: repositoryRoot })
  return result.stdout
    .toString()
    .split('\n')
    .filter((file) => file && existsSync(resolve(repositoryRoot, file)))
}

async function directoryNames(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
}

function agentInstructionFiles(files: string[]): string[] {
  return files.filter((file) => /(^|\/)(AGENTS|CLAUDE)\.md$/.test(file))
}

describe('tooling', () => {
  const files = trackedFiles()

  test('Bun is the only package manager', () => {
    const foreignLockfiles = files.filter((file) =>
      /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(file),
    )
    expect(foreignLockfiles).toEqual([])
  })

  test('Oxlint and Oxfmt are the only lint and format setup', async () => {
    const parallelConfigs = files.filter((file) =>
      /(^|\/)(\.eslintrc[^/]*|eslint\.config\.[^/]+|\.prettierrc[^/]*|prettier\.config\.[^/]+)$/.test(
        file,
      ),
    )
    expect(parallelConfigs).toEqual([])

    const manifests = files.filter((file) => file.endsWith('package.json'))
    const parallelPackages: string[] = []
    for (const manifestPath of manifests) {
      const manifest = await readManifest(manifestPath)
      const names = Object.keys({
        ...manifest.dependencies,
        ...manifest.devDependencies,
      })
      for (const name of names) {
        const isLinter = /^(eslint|prettier)$|^@?(typescript-)?eslint\//.test(
          name,
        )
        if (isLinter) parallelPackages.push(`${manifestPath}: ${name}`)
      }
    }
    expect(parallelPackages).toEqual([])
  })
})

describe('Studio layout', () => {
  test('application code lives in features or proven shared folders', async () => {
    expect(await directoryNames(studioSource)).toEqual([
      'components',
      'features',
      'hooks',
      'lib',
      'routes',
      'server',
    ])
  })

  test('file routes only compose feature components', async () => {
    const routesDirectory = resolve(studioSource, 'routes')
    const routeFiles = (await readdir(routesDirectory)).filter((name) =>
      name.endsWith('.tsx'),
    )
    const routesWithLogic: string[] = []
    for (const name of routeFiles) {
      const source = await Bun.file(resolve(routesDirectory, name)).text()
      if (/\buse[A-Z]\w*\(|createServerFn|\bfetch\(/.test(source)) {
        routesWithLogic.push(name)
      }
    }
    expect(routesWithLogic).toEqual([])
  })

  test('packages do not grow generic utils, helpers, or common folders', () => {
    const generic = trackedFiles().filter((file) =>
      /^packages\/[^/]+\/src\/(.+\/)?(utils|helpers|common)\//.test(file),
    )
    expect(generic).toEqual([])
  })
})

describe('agent instructions', () => {
  const files = trackedFiles()

  test('AGENTS.md is the CLAUDE.md file for every agent', async () => {
    const link = resolve(repositoryRoot, 'AGENTS.md')
    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect(await readlink(link)).toBe('CLAUDE.md')
  })

  test('root instructions stay within their byte budget', async () => {
    const size = Bun.file(resolve(repositoryRoot, 'CLAUDE.md')).size
    expect(size).toBeLessThanOrEqual(rootInstructionByteBudget)
  })

  test('nested CLAUDE.md files only import their AGENTS.md', async () => {
    const nested = files.filter(
      (file) => file.endsWith('/CLAUDE.md') && file !== 'CLAUDE.md',
    )
    for (const file of nested) {
      const source = await Bun.file(resolve(repositoryRoot, file)).text()
      expect(source.trim(), file).toBe('@AGENTS.md')
    }
  })

  test('linked files and named root scripts exist', async () => {
    const manifest = await readManifest('package.json')
    const scripts = Object.keys(manifest.scripts ?? {})
    const problems: string[] = []
    for (const file of agentInstructionFiles(files)) {
      const absolute = resolve(repositoryRoot, file)
      if ((await lstat(absolute)).isSymbolicLink()) continue
      const source = await Bun.file(absolute).text()
      for (const [, target] of source.matchAll(/\]\(([^)#\s]+)[^)]*\)/g)) {
        if (!target || /^[a-z]+:/.test(target)) continue
        const linked = Bun.file(resolve(dirname(absolute), target))
        if (!(await linked.exists())) problems.push(`${file} -> ${target}`)
      }
      for (const [, script] of source.matchAll(/`bun run (?!--)([\w:-]+)/g)) {
        if (script && !scripts.includes(script)) {
          problems.push(`${file}: bun run ${script}`)
        }
      }
    }
    expect(problems).toEqual([])
  })
})
