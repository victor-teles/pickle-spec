import { relative, resolve } from 'node:path'
import {
  latestFinishedTestRun,
  openTestRunStore,
  selectRerunResults,
} from '@pickle-spec/runner'
import { resolveProjectChangedPaths } from '../changed-paths'
import type { RunCommandInput } from '../command-inputs'
import {
  resolveConfigFile,
  defaultExtensionsFile,
  defaultSpecificationGlob,
  type PickleConfig,
} from '../configuration/config'
import { loadPersistedRun } from './project-run/inputs'
import type { ProjectRunOptions } from './project-run/types'
import { matchesSpecificationPatterns } from './watch/watch-files'

type NarrowedRunInput = RunCommandInput &
  Pick<ProjectRunOptions, 'specificationUris'>

/** What `--changed-since` or `--last-failed` leaves to run. */
export type RunNarrowing<Input extends NarrowedRunInput = NarrowedRunInput> =
  | { kind: 'run'; args: Input; reasons: string[] }
  /** Nothing to run; the command prints `message` and exits 0. */
  | { kind: 'nothing'; message: string }

function projectPath(root: string, path: string): string {
  return relative(root, resolve(root, path)).replaceAll('\\', '/')
}

async function lastFailedRun<Input extends NarrowedRunInput>(
  args: Input,
  root: string,
): Promise<RunNarrowing<Input>> {
  const latest = await latestFinishedTestRun(openTestRunStore({ root }))
  if (!latest) {
    throw new Error(
      '--last-failed found no finished Test run in this project. Run pickle run first.',
    )
  }
  const { manifest } = await loadPersistedRun(root, latest.id)
  const failures = selectRerunResults(manifest, { failures: true })
  if (failures.length === 0) {
    return {
      kind: 'nothing',
      message: `LAST FAILED Test run ${latest.id} has no failures; nothing to rerun.`,
    }
  }
  const noun = failures.length === 1 ? 'failure' : 'failures'
  return {
    kind: 'run',
    args: { ...args, rerunId: latest.id, failures: true },
    reasons: [
      `LAST FAILED rerunning ${failures.length} ${noun} from Test run ${latest.id}`,
    ],
  }
}

/**
 * Selects the Specification files changed since `ref`. A change to the
 * configuration or extensions file selects every Specification, because it
 * can change how any Scenario runs. Application code is not mapped.
 */
async function changedSpecifications<Input extends NarrowedRunInput>(
  args: Input,
  config: PickleConfig,
  root: string,
  ref: string,
): Promise<RunNarrowing<Input>> {
  const changed = await resolveProjectChangedPaths(root, ref)
  const changedPaths = new Set(changed.paths)
  const configurationFiles = [
    projectPath(root, await resolveConfigFile(root, args.configPath)),
    projectPath(root, args.extensionsPath ?? defaultExtensionsFile),
  ]
  const changedConfiguration = configurationFiles.filter((path) =>
    changedPaths.has(path),
  )
  if (changedConfiguration.length > 0) {
    return {
      kind: 'run',
      args,
      reasons: changedConfiguration.map(
        (path) =>
          `CHANGED ${path} (configuration changed since ${ref}): selecting every Specification`,
      ),
    }
  }
  const patterns = [
    args.pattern ?? config.specifications ?? defaultSpecificationGlob,
  ].flat()
  const specificationUris: string[] = []
  for (const path of changed.paths) {
    if (!matchesSpecificationPatterns(root, path, patterns)) continue
    // A deleted file is changed but has nothing left to run.
    if (await Bun.file(resolve(root, path)).exists()) {
      specificationUris.push(path)
    }
  }
  if (specificationUris.length === 0) {
    return {
      kind: 'nothing',
      message: `CHANGED no Specification changed since ${ref}; nothing to run.`,
    }
  }
  return {
    kind: 'run',
    args: { ...args, specificationUris },
    reasons: specificationUris.map(
      (path) => `CHANGED ${path} (changed since ${ref})`,
    ),
  }
}

/**
 * Applies `--last-failed` and `--changed-since` before a Test run exists, so
 * a caller error (exit 2) or an empty selection (exit 0) creates no run.
 */
export function narrowRunInput<Input extends NarrowedRunInput>(
  args: Input,
  config: PickleConfig,
  root: string,
): Promise<RunNarrowing<Input>> {
  if (args.lastFailed) return lastFailedRun(args, root)
  if (args.changedSince !== undefined) {
    return changedSpecifications(args, config, root, args.changedSince)
  }
  return Promise.resolve({ kind: 'run', args, reasons: [] })
}
