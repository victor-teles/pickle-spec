import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import {
  resolveLocalProjectStorage,
  type TestArtifact,
  type TestResult,
} from '@pickle-spec/runner'
import type { RunSnapshot } from './mcp-runs'

const textMediaTypes = new Set([
  'application/json',
  'application/x-ndjson',
  'application/xml',
])
const textExtensions = new Set(['.txt', '.log', '.json', '.ndjson', '.xml'])
const imageMediaTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
])
const maxImageBytes = 5 * 1024 * 1024

export type ArtifactRead =
  | {
      delivery: 'text'
      artifact: TestArtifact
      text: string
      truncated: boolean
    }
  | {
      delivery: 'image'
      artifact: TestArtifact
      data: string
      mimeType: string
    }
  | { delivery: 'path'; artifact: TestArtifact; reason: string }

function stepArtifacts(result: TestResult): TestArtifact[] {
  return result.attempts.flatMap((attempt) =>
    attempt.steps.flatMap((step) => [
      ...(step.artifacts ?? []),
      ...step.resolvedActions.flatMap((action) => {
        const screenshots = action.evidence?.screenshots
        if (!screenshots) return []
        return [screenshots.before, screenshots.after].flatMap((screenshot) =>
          screenshot.state === 'available' ? [screenshot.artifact] : [],
        )
      }),
    ]),
  )
}

/** Lists every test artifact a run's results reference, without duplicates. */
export function runArtifacts(snapshot: RunSnapshot): TestArtifact[] {
  const byPath = new Map<string, TestArtifact>()
  for (const result of snapshot.manifest?.results ?? []) {
    for (const artifact of stepArtifacts(result)) {
      if (!byPath.has(artifact.path)) byPath.set(artifact.path, artifact)
    }
  }
  return [...byPath.values()]
}

function containedIn(path: string, directory: string): boolean {
  return path.startsWith(`${directory}${sep}`)
}

function isText(artifact: TestArtifact): boolean {
  const mediaType = artifact.mediaType?.split(';')[0]?.trim()
  if (mediaType) {
    return mediaType.startsWith('text/') || textMediaTypes.has(mediaType)
  }
  return textExtensions.has(extname(artifact.path).toLowerCase())
}

/**
 * Reads one artifact recorded by the run. The path must be listed in the
 * run's results and resolve, without following a final symlink, inside that
 * run's artifacts directory.
 */
export async function readRunArtifact(
  root: string,
  snapshot: RunSnapshot,
  path: string,
  maxTextBytes: number,
): Promise<ArtifactRead> {
  const artifact = runArtifacts(snapshot).find((item) => item.path === path)
  if (!artifact) {
    throw new Error(
      `Test run "${snapshot.id}" has no artifact at ${path}. Use get_test_results to list artifact paths.`,
    )
  }
  const artifactsDirectory = await realpath(
    resolve(
      resolveLocalProjectStorage(root).runsDirectory,
      snapshot.id,
      'artifacts',
    ),
  )
  const physicalPath = await realpath(resolve(artifact.path))
  if (!containedIn(physicalPath, artifactsDirectory)) {
    throw new Error('Artifact path must stay inside its owning test run')
  }
  // Take the identity before opening: if a directory on the path is swapped
  // between the containment check and open, the opened file will not match.
  const checked = await stat(physicalPath)
  const handle = await open(
    physicalPath,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  )
  try {
    const opened = await handle.stat()
    if (opened.dev !== checked.dev || opened.ino !== checked.ino) {
      throw new Error('Artifact changed while it was being read')
    }
    if (isText(artifact)) {
      const length = Math.min(opened.size, maxTextBytes)
      const buffer = Buffer.alloc(length)
      await handle.read(buffer, 0, length, 0)
      return {
        delivery: 'text',
        artifact,
        text: new TextDecoder().decode(buffer),
        truncated: opened.size > length,
      }
    }
    const mimeType = artifact.mediaType ?? ''
    if (!imageMediaTypes.has(mimeType)) {
      return {
        delivery: 'path',
        artifact,
        reason: `Binary artifact (${artifact.mediaType ?? 'unknown media type'}); read it from the path.`,
      }
    }
    if (opened.size > maxImageBytes) {
      return {
        delivery: 'path',
        artifact,
        reason: `Image is larger than ${maxImageBytes} bytes; read it from the path.`,
      }
    }
    const buffer = Buffer.alloc(opened.size)
    await handle.read(buffer, 0, opened.size, 0)
    return {
      delivery: 'image',
      artifact,
      data: buffer.toString('base64'),
      mimeType,
    }
  } finally {
    await handle.close()
  }
}
