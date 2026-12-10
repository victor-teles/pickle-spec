import type {
  RunEvent,
  RunEventPayload,
  RunEventScope,
  TestResult,
  TestRunSchemaVersion,
  TestRunShard,
} from '../../execution/run-scenario'
import {
  authoredPlanRunSchemaVersion,
  testRunSchemaVersion,
} from '../../execution/run-scenario'
import { isSetupAttempt } from '../../execution/contracts/test-result-types'
import { requiredValue } from '../../required-value'
import { recordableTestResult } from '../../results/public-results'
import {
  aggregateTestResultState,
  materializeTestResults,
  type TestRunManifest,
} from '../../results/test-run-store'
import type { RunArchive, RunArchiveArtifact } from '../archive'
import {
  assertArchiveArtifactPayloads,
  mapEventArtifacts,
} from './archive-artifacts'
import { RunArchiveMergeError } from './archive-merge-error'
import { assertConsistentRunArchive } from './archive-validation'

export interface MergeRunArchivesOptions {
  /** ID of the merged Test run. */
  id: string
}

type RunStartedEvent = Extract<RunEvent, { type: 'run-started' }>
type RunStartedRun = Extract<RunEventPayload, { type: 'run-started' }>['run']

interface PositionedArchive {
  archive: RunArchive
  /** 1-based position after shard ordering; names the artifact directory. */
  position: number
  results: ReadonlyMap<string, TestResult>
}

/**
 * Whether a Test result belongs to a setup Scenario. Setup Scenarios are not
 * shard positions: each shard runs a setup its selected dependents need, so
 * the same setup result can appear in several shard archives. A result whose
 * attempts are not all setup attempts is never shared.
 */
export function isSharedSetupResult(result: TestResult): boolean {
  return result.attempts.length > 0 && result.attempts.every(isSetupAttempt)
}

function resultIdentity(scope: RunEventScope): string {
  return [
    scope.scenarioId,
    scope.examplesRowId ?? '',
    scope.executionTargetProfileId,
  ].join('\u0000')
}

function resultsByIdentity(archive: RunArchive): Map<string, TestResult> {
  const groups = new Map<string, RunEvent[]>()
  for (const event of archive.events) {
    if (event.type !== 'scenario-finished') continue
    const identity = resultIdentity(event.scope)
    groups.set(identity, [...(groups.get(identity) ?? []), event])
  }
  return new Map(
    [...groups].map(([identity, events]) => [
      identity,
      requiredValue(materializeTestResults(events)[0]),
    ]),
  )
}

function quotedIds(archives: readonly RunArchive[]): string {
  return archives.map(({ manifest }) => `"${manifest.id}"`).join(', ')
}

function assertDistinctArchives(archives: readonly RunArchive[]): void {
  if (archives.length === 0) {
    throw new RunArchiveMergeError(
      'no-archives',
      'Merge requires at least one run archive',
    )
  }
  const repeated = archives.filter(
    (archive, index) =>
      archives.findIndex(
        ({ manifest }) => manifest.id === archive.manifest.id,
      ) !== index,
  )
  if (repeated.length > 0) {
    throw new RunArchiveMergeError(
      'duplicate-archive',
      `Run archive ${quotedIds(repeated)} is given more than once`,
    )
  }
}

const sharedManifestFields = [
  {
    field: 'applicationRevision',
    code: 'application-revision-mismatch',
    label: 'application revision',
  },
  { field: 'suite', code: 'suite-mismatch', label: 'suite' },
  { field: 'sourceRunId', code: 'source-run-mismatch', label: 'source run' },
] as const

function assertSharedMetadata(archives: readonly RunArchive[]): void {
  for (const { field, code, label } of sharedManifestFields) {
    const values = [...new Set(archives.map(({ manifest }) => manifest[field]))]
    if (values.length > 1) {
      const found = values
        .map((value) => (value === undefined ? 'none' : `"${value}"`))
        .join(', ')
      throw new RunArchiveMergeError(
        code,
        `Run archives must share one ${label}; found ${found}`,
      )
    }
  }
}

function shardOf(archive: RunArchive): TestRunShard {
  return requiredValue(archive.manifest.shard)
}

function assertCompleteShards(
  archives: readonly RunArchive[],
  total: number,
): void {
  const indexes = archives.map((archive) => shardOf(archive).index)
  const repeated = [
    ...new Set(
      indexes.filter((index, position) => indexes.indexOf(index) !== position),
    ),
  ]
  if (repeated.length > 0) {
    throw new RunArchiveMergeError(
      'duplicate-shard',
      `Shard ${repeated.join(', ')} of ${total} appears more than once`,
    )
  }
  const missing = Array.from({ length: total }, (_, index) => index + 1).filter(
    (index) => !indexes.includes(index),
  )
  if (missing.length > 0) {
    throw new RunArchiveMergeError(
      'missing-shard',
      `Shard ${missing.join(', ')} of ${total} is missing`,
    )
  }
}

/** Validates shard coordinates and orders sharded archives by shard index. */
function orderByShard(archives: readonly RunArchive[]): RunArchive[] {
  const sharded = archives.filter(({ manifest }) => manifest.shard)
  if (sharded.length === 0) return [...archives]
  const unsharded = archives.filter(({ manifest }) => !manifest.shard)
  if (unsharded.length > 0) {
    throw new RunArchiveMergeError(
      'unsharded-archive',
      `Run archive ${quotedIds(unsharded)} records no shard, but ${quotedIds(sharded)} do`,
    )
  }
  const totals = [...new Set(sharded.map((archive) => shardOf(archive).total))]
  if (totals.length > 1) {
    throw new RunArchiveMergeError(
      'shard-total-mismatch',
      `Run archives record different shard totals: ${totals.join(', ')}`,
    )
  }
  assertCompleteShards(sharded, requiredValue(totals[0]))
  return sharded.toSorted(
    (left, right) => shardOf(left).index - shardOf(right).index,
  )
}

function isWorse(left: TestResult, right: TestResult): boolean {
  return (
    left.state !== right.state &&
    aggregateTestResultState([left, right]) === left.state
  )
}

function offsetKey(position: number, identity: string): string {
  return `${position}\u0000${identity}`
}

function duplicateResultError(
  identity: string,
  owners: readonly PositionedArchive[],
): RunArchiveMergeError {
  const result = requiredValue(owners[0]?.results.get(identity))
  return new RunArchiveMergeError(
    'duplicate-result',
    `Scenario "${result.scenario.name}" on execution target profile ` +
      `"${result.executionTargetProfile.id}" has Test results in run archives ` +
      quotedIds(owners.map(({ archive }) => archive)),
  )
}

/**
 * Plans attempt-number offsets for setup results that several shards share.
 * Their attempts are unioned in shard order, except that the shard with the
 * worst state goes last so the merged result keeps that state. Any other
 * result in more than one archive rejects the merge.
 */
function sharedResultOffsets(
  positioned: readonly PositionedArchive[],
): Map<string, number> {
  const owners = new Map<string, PositionedArchive[]>()
  for (const entry of positioned) {
    for (const identity of entry.results.keys()) {
      owners.set(identity, [...(owners.get(identity) ?? []), entry])
    }
  }
  const offsets = new Map<string, number>()
  for (const [identity, entries] of owners) {
    if (entries.length < 2) continue
    const resultOf = (entry: PositionedArchive) =>
      requiredValue(entry.results.get(identity))
    if (!entries.every((entry) => isSharedSetupResult(resultOf(entry)))) {
      throw duplicateResultError(identity, entries)
    }
    let offset = 0
    for (const entry of entries.toSorted(
      (left, right) =>
        Number(isWorse(resultOf(left), resultOf(right))) -
        Number(isWorse(resultOf(right), resultOf(left))),
    )) {
      offsets.set(offsetKey(entry.position, identity), offset)
      offset += Math.max(
        ...resultOf(entry).attempts.map((item) => item.attempt),
      )
    }
  }
  return offsets
}

function shardArtifactPath(position: number): (path: string) => string {
  const prefix = 'artifacts/'
  return (path) =>
    path.startsWith(prefix)
      ? `${prefix}shard-${position}/${path.slice(prefix.length)}`
      : path
}

function renumberedEvent(
  event: RunEvent,
  attemptOffset: number,
  scheduleOffset: number,
): RunEvent {
  if (event.type === 'run-started') return event
  const scope = { ...event.scope, attempt: event.scope.attempt + attemptOffset }
  if (event.type !== 'scenario-finished') return { ...event, scope }
  const finished: RunEvent = {
    ...event,
    scope,
    attempt: {
      ...event.attempt,
      attempt: event.attempt.attempt + attemptOffset,
    },
  }
  if (event.scheduleIndex !== undefined) {
    finished.scheduleIndex = event.scheduleIndex + scheduleOffset
  }
  return finished
}

function attemptOffsetFor(
  event: RunEvent,
  position: number,
  offsets: ReadonlyMap<string, number>,
): number {
  if (event.type === 'run-started') return 0
  return offsets.get(offsetKey(position, resultIdentity(event.scope))) ?? 0
}

function mergedEvents(
  positioned: readonly PositionedArchive[],
  offsets: ReadonlyMap<string, number>,
  started: RunStartedEvent,
): RunEvent[] {
  const events: RunEvent[] = [started]
  let resultsBefore = 0
  for (const { archive, position } of positioned) {
    const mapPath = shardArtifactPath(position)
    for (const event of archive.events) {
      if (event.type === 'run-started') continue
      const renumbered = renumberedEvent(
        mapEventArtifacts(event, mapPath),
        attemptOffsetFor(event, position, offsets),
        resultsBefore,
      )
      events.push({ ...renumbered, sequence: events.length + 1 })
    }
    resultsBefore += archive.manifest.results.length
  }
  return events
}

function mergedArtifacts(
  positioned: readonly PositionedArchive[],
): RunArchiveArtifact[] {
  return positioned.flatMap(({ archive, position }) => {
    const mapPath = shardArtifactPath(position)
    return archive.artifacts.map((artifact) => ({
      ...artifact,
      path: mapPath(artifact.path),
    }))
  })
}

function timestampBound(values: readonly string[], latest: boolean): string {
  const sorted = values.toSorted(
    (left, right) => Date.parse(left) - Date.parse(right),
  )
  return requiredValue(latest ? sorted.at(-1) : sorted[0])
}

function sharedEvidencePersistence(
  archives: readonly RunArchive[],
): RunStartedRun['evidencePersistence'] {
  const policies = new Set(
    archives.map(
      ({ events }) =>
        events.find(
          (event): event is RunStartedEvent => event.type === 'run-started',
        )?.run.evidencePersistence,
    ),
  )
  return policies.size === 1 ? [...policies][0] : undefined
}

function startedRun(
  archives: readonly RunArchive[],
  id: string,
): RunStartedRun {
  const first = requiredValue(archives[0]).manifest
  const run: RunStartedRun = {
    id,
    startedAt: timestampBound(
      archives.map(({ manifest }) => manifest.startedAt),
      false,
    ),
    mergedFrom: archives.map(({ manifest }) => manifest.id),
  }
  if (first.sourceRunId) run.sourceRunId = first.sourceRunId
  if (first.suite) run.suite = first.suite
  if (first.applicationRevision) {
    run.applicationRevision = first.applicationRevision
  }
  const evidencePersistence = sharedEvidencePersistence(archives)
  if (evidencePersistence) run.evidencePersistence = evidencePersistence
  return run
}

function mergedManifest(
  run: RunStartedRun,
  archives: readonly RunArchive[],
  events: readonly RunEvent[],
  schemaVersion: TestRunSchemaVersion,
): TestRunManifest {
  const results = materializeTestResults(events).map(recordableTestResult)
  const manifest: TestRunManifest = {
    schemaVersion,
    id: run.id,
    startedAt: run.startedAt,
    finishedAt: timestampBound(
      archives.map(({ manifest: source }) => requiredValue(source.finishedAt)),
      true,
    ),
    state: aggregateTestResultState(results),
    results,
    mergedFrom: run.mergedFrom,
  }
  if (run.sourceRunId) manifest.sourceRunId = run.sourceRunId
  if (run.suite) manifest.suite = run.suite
  if (run.applicationRevision) {
    manifest.applicationRevision = run.applicationRevision
  }
  return manifest
}

/**
 * Merges validated run archives, such as one per shard, into one run archive
 * with a new Test run ID. Rejects inputs that would not form one consistent
 * Test run. The result passes the same checks as `pickle import`.
 */
export function mergeRunArchives(
  archives: readonly RunArchive[],
  options: MergeRunArchivesOptions,
): RunArchive {
  assertDistinctArchives(archives)
  assertSharedMetadata(archives)
  const ordered = orderByShard(archives)
  const positioned = ordered.map((archive, index) => ({
    archive,
    position: index + 1,
    results: resultsByIdentity(archive),
  }))
  const offsets = sharedResultOffsets(positioned)
  const schemaVersion = ordered.some(
    (archive) => archive.schemaVersion === authoredPlanRunSchemaVersion,
  )
    ? authoredPlanRunSchemaVersion
    : testRunSchemaVersion
  const run = startedRun(ordered, options.id)
  const events = mergedEvents(positioned, offsets, {
    schemaVersion,
    sequence: 1,
    occurredAt: run.startedAt,
    type: 'run-started',
    run,
  })
  const merged: RunArchive = {
    schemaVersion,
    kind: 'run-archive',
    manifest: mergedManifest(run, ordered, events, schemaVersion),
    events,
    artifacts: mergedArtifacts(positioned),
  }
  assertConsistentRunArchive(merged)
  assertArchiveArtifactPayloads(merged)
  return merged
}
