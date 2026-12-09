import { relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openTestRunStore } from '@pickle-spec/runner'
import {
  parseSpecification,
  validateSpecificationMetadata,
} from '@pickle-spec/spec'
import { defaultExtensionsFile } from '../../configuration/config'
import { extensionsSchema, type Extensions } from '../../extensions/extensions'

export async function loadExtensions(
  path?: string,
  root = process.cwd(),
): Promise<Extensions> {
  const selectedPath = path ?? defaultExtensionsFile
  const absolutePath = resolve(root, selectedPath)
  if (!(await Bun.file(absolutePath).exists())) {
    if (!path) return {}
    throw new Error(`Extensions file not found: ${selectedPath}`)
  }
  return extensionsSchema.parse(
    (await import(pathToFileURL(absolutePath).href)).default ?? {},
  )
}

/** A Specification source that is not on disk, such as an unsaved proposal. */
export interface InlineSpecification {
  uri: string
  source: string
}

export async function loadProjectSpecifications(
  patterns: string | string[],
  language: string | undefined,
  root: string,
  inline: readonly InlineSpecification[] = [],
) {
  const paths = new Set<string>()
  for (const pattern of Array.isArray(patterns) ? patterns : [patterns]) {
    const glob = new Bun.Glob(pattern)
    for await (const path of glob.scan({
      cwd: root,
      absolute: true,
      onlyFiles: true,
    }))
      paths.add(path)
  }
  if (paths.size === 0 && inline.length === 0) return []
  const inlineUris = new Set(inline.map((file) => file.uri))
  const disk = await Promise.all(
    [...paths].toSorted().map(async (path) => ({
      uri: relative(root, path),
      source: await Bun.file(path).text(),
    })),
  )
  // An inline source replaces the file at the same path for this run only.
  const files = [
    ...disk.filter((file) => !inlineUris.has(file.uri)),
    ...inline.map((file) => ({ uri: file.uri, source: file.source })),
  ]
  validateSpecificationMetadata(files, language)
  return files.map((file) =>
    parseSpecification({
      source: file.source,
      uri: file.uri,
      language,
    }),
  )
}

export async function discoverSpecifications(
  patterns: string | string[],
  language: string | undefined,
  root: string,
  inline: readonly InlineSpecification[] = [],
) {
  const specifications = await loadProjectSpecifications(
    patterns,
    language,
    root,
    inline,
  )
  if (specifications.length === 0) {
    const description = Array.isArray(patterns) ? patterns.join(', ') : patterns
    throw new Error(`No specifications found matching: ${description}`)
  }
  return specifications
}

export async function loadPersistedRun(root: string, runId: string) {
  const store = openTestRunStore({ root })
  const run = await store.open(runId)
  const events = await run.events()
  if (events.length === 0) throw new Error(`Unknown test run "${runId}"`)
  const manifest = await run.materialize({ finished: false })
  return { manifest, events }
}
