import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  importRunArchive,
  mergeRunArchives,
  publishTestRunExports,
  type RunArchive,
  readRunArchive,
} from '@pickle-spec/runner'
import type { MergeCommandInput } from '../command-inputs'
import {
  loadConfigBestEffort,
  outputRedactor,
  reportTestRunExportOutcomes,
  testRunExportFailed,
} from './run-outputs'

async function importMergedArchive(
  root: string,
  merged: RunArchive,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'pickle-merge-'))
  try {
    const archivePath = join(directory, `${merged.manifest.id}.json`)
    await Bun.write(archivePath, `${JSON.stringify(merged)}\n`)
    await importRunArchive({ root, archivePath })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Merges run archives, such as one per shard, into one Test run with a new
 * ID, imports it into local history, and writes the requested outputs. The
 * exit code reports the merge, not the Test results: 0 when the merge and
 * every output succeeded, 2 otherwise.
 */
export async function runMergeCommand(
  input: MergeCommandInput,
): Promise<number> {
  const root = process.cwd()
  const archives: RunArchive[] = []
  for (const path of input.archivePaths) {
    archives.push(await readRunArchive(resolve(path)))
  }
  const merged = mergeRunArchives(archives, { id: crypto.randomUUID() })
  await importMergedArchive(root, merged)
  const outcomes = await publishTestRunExports({
    root,
    runId: merged.manifest.id,
    outputs: input.outputs,
    force: input.force,
    htmlArtifacts: input.allArtifacts ? 'all' : 'failures',
    redact: outputRedactor(await loadConfigBestEffort()),
  })
  reportTestRunExportOutcomes(outcomes, console.error)
  console.log(
    JSON.stringify({
      kind: 'merged-run',
      id: merged.manifest.id,
      state: merged.manifest.state,
      sourceArchives: input.archivePaths,
      mergedFrom: merged.manifest.mergedFrom,
      results: merged.manifest.results.length,
    }),
  )
  return testRunExportFailed(outcomes) ? 2 : 0
}
