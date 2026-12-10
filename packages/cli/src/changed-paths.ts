import { posix } from 'node:path'

/**
 * Resolves the file paths changed since a git ref, for `--changed-since` on
 * `pickle run` (Specification selection) and `pickle explore` (focus hint).
 *
 * Changed paths are:
 * - committed changes between the merge base of `<ref>` and `HEAD`
 *   (`git diff --name-only <ref>...HEAD`), and
 * - uncommitted changes: staged and unstaged edits to tracked files
 *   (`git diff --name-only HEAD`) plus untracked files that are not ignored
 *   (`git ls-files --others --exclude-standard`).
 *
 * Paths are relative to the repository root, sorted, and deduplicated. Only
 * names are read; file content never is.
 */
export interface ChangedPaths {
  ref: string
  /** At most `limit` paths, sorted; every path when no limit is given. */
  paths: string[]
  /** Every changed path found, before the cap. */
  total: number
}

/** A `--changed-since` problem that is the caller's to fix (exit 2). */
export class ChangedSinceError extends Error {
  override name = 'ChangedSinceError'
}

const maxRefLength = 256

function hasWhitespaceOrControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code <= 0x20 || code === 0x7f || /\s/.test(character)) return true
  }
  return false
}

interface GitResult {
  exitCode: number
  stdout: string
  stderr: string
}

async function git(root: string, args: readonly string[]): Promise<GitResult> {
  let child
  try {
    child = Bun.spawn({
      cmd: ['git', ...args],
      cwd: root,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    })
  } catch {
    throw new ChangedSinceError(
      '--changed-since needs git, and git could not be started. Install git or omit --changed-since.',
    )
  }
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? ''
}

/**
 * Rejects values that could be read as an option, and values no ref can be
 * (empty, too long, whitespace or control characters). Whether the ref names
 * a commit is left to `git rev-parse --verify`.
 */
export function validateChangedSinceRef(ref: string): string {
  const trimmed = ref.trim()
  if (!trimmed) {
    throw new ChangedSinceError('--changed-since requires a git ref')
  }
  if (trimmed.startsWith('-')) {
    throw new ChangedSinceError(
      `--changed-since "${trimmed}" looks like an option. Pass a git ref such as main or HEAD~3.`,
    )
  }
  if (trimmed.length > maxRefLength || hasWhitespaceOrControl(trimmed)) {
    throw new ChangedSinceError(
      `--changed-since "${trimmed}" is not a valid git ref. Pass a branch, tag, or commit such as main or HEAD~3.`,
    )
  }
  return trimmed
}

async function requireRepository(root: string): Promise<void> {
  const inside = await git(root, ['rev-parse', '--is-inside-work-tree'])
  if (inside.exitCode !== 0 || inside.stdout.trim() !== 'true') {
    throw new ChangedSinceError(
      '--changed-since needs a git repository, and this project is not inside one.',
    )
  }
}

async function requireCommit(root: string, ref: string): Promise<void> {
  const verified = await git(root, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${ref}^{commit}`,
  ])
  if (verified.exitCode !== 0) {
    throw new ChangedSinceError(
      `--changed-since "${ref}" does not name a commit in this repository. Fetch it or pass another ref.`,
    )
  }
}

async function names(root: string, args: readonly string[]): Promise<string[]> {
  const result = await git(root, args)
  if (result.exitCode !== 0) {
    throw new ChangedSinceError(
      `git ${args[0]} failed while resolving --changed-since: ${firstLine(result.stderr) || `exit ${result.exitCode}`}`,
    )
  }
  return result.stdout.split('\0').filter((path) => path.length > 0)
}

/**
 * Lists the paths changed since `ref`. Throws {@link ChangedSinceError} for
 * an option-like or invalid ref, a ref that names no commit, a project
 * outside a git repository, or any git failure.
 */
export async function resolveChangedPaths(
  root: string,
  ref: string,
  limit = Number.POSITIVE_INFINITY,
): Promise<ChangedPaths> {
  const validRef = validateChangedSinceRef(ref)
  await requireRepository(root)
  await requireCommit(root, validRef)
  const [committed, uncommitted, untracked] = await Promise.all([
    names(root, [
      'diff',
      '--name-only',
      '-z',
      '--no-renames',
      `${validRef}...HEAD`,
      '--',
    ]),
    names(root, ['diff', '--name-only', '-z', '--no-renames', 'HEAD', '--']),
    names(root, [
      'ls-files',
      '--others',
      '--exclude-standard',
      '--full-name',
      '-z',
    ]),
  ])
  const all = [
    ...new Set([...committed, ...uncommitted, ...untracked]),
  ].toSorted()
  return { ref: validRef, paths: all.slice(0, limit), total: all.length }
}

/**
 * Every path changed since `ref`, relative to the project root `root` instead
 * of the repository root. A changed path outside the project starts with `../`.
 */
export async function resolveProjectChangedPaths(
  root: string,
  ref: string,
): Promise<ChangedPaths> {
  const changed = await resolveChangedPaths(root, ref)
  const prefix = await git(root, ['rev-parse', '--show-prefix'])
  if (prefix.exitCode !== 0) {
    throw new ChangedSinceError(
      `git rev-parse failed while resolving --changed-since: ${firstLine(prefix.stderr) || `exit ${prefix.exitCode}`}`,
    )
  }
  const projectDirectory = prefix.stdout.trim().replace(/\/$/, '') || '.'
  return {
    ...changed,
    paths: changed.paths.map((path) => posix.relative(projectDirectory, path)),
  }
}
