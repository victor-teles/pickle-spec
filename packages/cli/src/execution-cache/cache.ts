import { relative } from 'node:path'
import type { ExecutionCacheEntryMetadata } from '@pickle-spec/runner'
import type { CacheCommandInput } from '../command-inputs'
import { loadConfig } from '../configuration/config'
import { openProjectCache } from './project-cache'

export interface CacheCommandOptions {
  projectRoot?: string
  cacheRoot?: string
  env?: Record<string, string | undefined>
  report?: (message: string) => void
}

function byteCount(value: number): string {
  if (value < 1_024) return `${value} B`
  if (value < 1_024 * 1_024) return `${(value / 1_024).toFixed(1)} KiB`
  return `${(value / (1_024 * 1_024)).toFixed(1)} MiB`
}

function entryWord(count: number): string {
  return count === 1 ? 'entry' : 'entries'
}

function columns(rows: readonly (readonly string[])[]): string[] {
  const widths = rows[0]?.map((_, index) =>
    Math.max(...rows.map((row) => row[index]?.length ?? 0)),
  )
  return rows.map((row) =>
    row
      .map((cell, index) => cell.padEnd(widths?.[index] ?? 0))
      .join('  ')
      .trimEnd(),
  )
}

/** One line per entry: what it replays, for which revision, and its size. */
function entryLines(entries: readonly ExecutionCacheEntryMetadata[]): string[] {
  if (entries.length === 0) return ['No Execution cache entries.']
  const rows = [...entries]
    .toSorted(
      (left, right) =>
        left.key.executionTargetProfileId.localeCompare(
          right.key.executionTargetProfileId,
        ) || left.key.scenarioId.localeCompare(right.key.scenarioId),
    )
    .map((entry) => [
      entry.key.executionTargetProfileId,
      entry.key.scenarioId,
      entry.key.scenarioRevision.slice(0, 12),
      entry.key.applicationRevision,
      byteCount(entry.sizeBytes),
      entry.createdAt,
    ])
  return columns([
    ['PROFILE', 'SCENARIO', 'REVISION', 'APPLICATION', 'SIZE', 'RECORDED'],
    ...rows,
  ])
}

interface StatsInput {
  root: string
  projectId?: string
  sharedDirectory?: string
  entries: readonly ExecutionCacheEntryMetadata[]
}

function statsLines(input: StatsInput): string[] {
  const { entries } = input
  const bytes = entries.reduce((total, entry) => total + entry.sizeBytes, 0)
  const profiles = new Map<string, number>()
  for (const entry of entries) {
    const id = entry.key.executionTargetProfileId
    profiles.set(id, (profiles.get(id) ?? 0) + 1)
  }
  const inference = entries.reduce(
    (total, entry) => total + entry.evaluationInferenceCount,
    0,
  )
  const lines = ['Execution cache']
  if (input.sharedDirectory) {
    lines.push(
      `  Project:          ${input.projectId} (shared by every checkout with this projectId)`,
      `  Shared directory: ${relative(input.root, input.sharedDirectory) || '.'}`,
      '  Default mode:     read-write; read-only when CI is set',
    )
  } else {
    lines.push(
      '  Project:          this checkout only (add projectId to share entries)',
      '  Default mode:     read-write',
    )
  }
  lines.push(`  Entries:          ${entries.length} (${byteCount(bytes)})`)
  if (profiles.size > 0) {
    const counts = [...profiles]
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([id, count]) => `${id} ${count}`)
    lines.push(`  By profile:       ${counts.join(', ')}`)
  }
  lines.push(
    `  Recorded with:    ${inference} model ${inference === 1 ? 'call' : 'calls'}; Replay makes none`,
  )
  return lines
}

export async function runCacheCommand(
  input: CacheCommandInput,
  options: CacheCommandOptions = {},
): Promise<number> {
  const report = options.report ?? console.log
  const root = options.projectRoot ?? process.cwd()
  const config = await loadConfig(input.configPath, root)
  const cache = await openProjectCache({
    root,
    config,
    cacheRoot: options.cacheRoot,
    env: options.env,
  })
  const entries = await cache.inspect()
  switch (input.operation) {
    case 'inspect':
      report(
        JSON.stringify(
          {
            kind: 'execution-cache-inspection',
            projectKey: cache.projectKey,
            projectId: cache.sharedDirectory ? config.projectId : undefined,
            sharedDirectory: cache.sharedDirectory,
            entries,
          },
          null,
          2,
        ),
      )
      return 0
    case 'ls':
      for (const line of entryLines(entries)) report(line)
      return 0
    case 'stats':
      for (const line of statsLines({
        root,
        projectId: config.projectId,
        sharedDirectory: cache.sharedDirectory,
        entries,
      })) {
        report(line)
      }
      return 0
    case 'clear':
      break
  }
  await cache.clear()
  report(
    `Cleared ${entries.length} Execution cache ${entryWord(entries.length)}`,
  )
  return 0
}
