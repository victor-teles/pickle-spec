import { existsSync, type FSWatcher, statSync, watch } from 'node:fs'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path'
import type { WatchChange } from './watch-scheduler'

export interface WatchedProjectFiles {
  root: string
  specificationPatterns: readonly string[]
  configurationPath: string
}

export interface ProjectFileWatcher {
  close(): void
}

const globCharacters = /[*?[\]{}!]/
const ignoredSegments = new Set(['node_modules', '.git'])

function toPosix(path: string): string {
  return path.replaceAll('\\', '/')
}

/** The directory a glob pattern cannot match outside of. */
function patternBase(root: string, pattern: string): string {
  const segments = toPosix(pattern).split('/')
  const firstGlob = segments.findIndex((segment) =>
    globCharacters.test(segment),
  )
  const fixed =
    firstGlob === -1 ? segments.slice(0, -1) : segments.slice(0, firstGlob)
  const base = fixed.join('/') || '.'
  return isAbsolute(pattern) ? resolve(base || '/') : resolve(root, base)
}

function nearestDirectory(path: string): string {
  let candidate = path
  while (!existsSync(candidate) || !statSync(candidate).isDirectory()) {
    const parent = dirname(candidate)
    if (parent === candidate) return candidate
    candidate = parent
  }
  return candidate
}

function isIgnored(uri: string): boolean {
  return uri.split('/').some((segment) => ignoredSegments.has(segment))
}

/** Whether a project-relative path is a Specification the run would discover. */
export function matchesSpecificationPatterns(
  root: string,
  uri: string,
  patterns: readonly string[],
): boolean {
  if (isIgnored(uri)) return false
  return patterns.some((pattern) =>
    new Bun.Glob(
      toPosix(isAbsolute(pattern) ? relative(root, pattern) : pattern),
    ).match(uri),
  )
}

function uniqueDirectories(
  root: string,
  patterns: readonly string[],
): string[] {
  const directories = [
    ...new Set(
      patterns.map((pattern) => nearestDirectory(patternBase(root, pattern))),
    ),
  ].toSorted()
  return directories.filter(
    (directory) =>
      !directories.some(
        (other) => other !== directory && directory.startsWith(`${other}/`),
      ),
  )
}

function watchSpecificationDirectory(
  files: WatchedProjectFiles,
  directory: string,
  onChange: (change: WatchChange) => void,
): FSWatcher {
  return watch(directory, { recursive: true }, (_event, filename) => {
    if (!filename) return
    const uri = toPosix(relative(files.root, join(directory, filename)))
    if (
      matchesSpecificationPatterns(files.root, uri, files.specificationPatterns)
    ) {
      onChange({ kind: 'specification', uri })
    }
  })
}

function watchConfiguration(
  configurationPath: string,
  onChange: (change: WatchChange) => void,
): FSWatcher | undefined {
  const directory = dirname(configurationPath)
  if (!existsSync(directory)) return undefined
  const name = basename(configurationPath)
  return watch(directory, (_event, filename) => {
    if (filename && basename(filename) === name) {
      onChange({ kind: 'configuration' })
    }
  })
}

/**
 * Watches Specification directories recursively and the configuration file's
 * directory, reporting project-relative Specification paths.
 */
export function watchProjectFiles(
  files: WatchedProjectFiles,
  onChange: (change: WatchChange) => void,
  onError: (error: Error) => void,
): ProjectFileWatcher {
  const watchers = uniqueDirectories(
    files.root,
    files.specificationPatterns,
  ).map((directory) => watchSpecificationDirectory(files, directory, onChange))
  const configuration = watchConfiguration(files.configurationPath, onChange)
  if (configuration) watchers.push(configuration)
  // A watched directory can disappear, or the platform can run out of watch
  // handles. Without a listener that error would crash the process.
  for (const watcher of watchers) watcher.on('error', onError)
  return {
    close() {
      for (const watcher of watchers) watcher.close()
    },
  }
}

/** Content fingerprint used to ignore saves that did not change a file. */
export async function fileFingerprint(
  path: string,
): Promise<string | undefined> {
  const file = Bun.file(path)
  if (!(await file.exists())) return undefined
  return Bun.hash(await file.arrayBuffer()).toString(36)
}

/** Fingerprints every Specification the patterns currently match. */
export async function specificationFingerprints(
  root: string,
  patterns: readonly string[],
): Promise<Map<string, string>> {
  const fingerprints = new Map<string, string>()
  for (const pattern of patterns) {
    for await (const path of new Bun.Glob(pattern).scan({
      cwd: root,
      absolute: true,
      onlyFiles: true,
    })) {
      const uri = toPosix(relative(root, path))
      const fingerprint = await fileFingerprint(path)
      if (fingerprint) fingerprints.set(uri, fingerprint)
    }
  }
  return fingerprints
}
