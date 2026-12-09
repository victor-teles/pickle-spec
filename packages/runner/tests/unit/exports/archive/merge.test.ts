import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  isSharedSetupResult,
  mergeRunArchives,
  type RunArchive,
  RunArchiveMergeError,
  type RunArchiveMergeErrorCode,
  readRunArchive,
  type ScenarioAttempt,
  type TestResult,
  type TestResultState,
  type TestRunShard,
} from '../../../../index'
import { requiredValue } from '../../../../src/required-value'
import { aggregateTestResultState } from '../../../../src/results/test-run-store'
import {
  importRunArchive,
  scenarioFinished,
  tempRoot,
  unavailableEvidence,
} from './fixtures'

const day = '2026-08-15'

function attemptFor(
  state: TestResultState,
  attempt = 1,
  extras: Partial<ScenarioAttempt> = {},
): ScenarioAttempt {
  const startedAt = `${day}T12:00:0${attempt}.000Z`
  return {
    attempt,
    startedAt,
    finishedAt: startedAt,
    durationMs: 0,
    state,
    steps: [],
    executionMode: 'replay',
    cacheOutcome: 'hit',
    inferenceCount: 0,
    evidenceAvailability: unavailableEvidence(),
    ...extras,
  }
}

function resultFor(
  name: string,
  attempts: ScenarioAttempt[],
  profile = 'deterministic',
): TestResult {
  const first = requiredValue(attempts[0])
  const final = requiredValue(attempts.at(-1))
  const result: TestResult = {
    schemaVersion: 2,
    specification: { name: 'Checkout', uri: 'features/checkout.feature' },
    scenario: { name, id: `scn${name.toLowerCase().replaceAll(' ', '')}` },
    executionTargetProfile: { id: profile },
    state: final.state,
    startedAt: first.startedAt,
    finishedAt: final.finishedAt,
    durationMs: 0,
    attempts,
  }
  if (attempts.length > 1 && final.state === 'passed') result.flaky = true
  return result
}

interface ArchiveOptions {
  shard?: TestRunShard
  applicationRevision?: string
  suite?: string
  schemaVersion?: 2 | 3
  artifactPaths?: string[]
}

function archiveFor(
  id: string,
  results: TestResult[],
  options: ArchiveOptions = {},
): RunArchive {
  const schemaVersion = options.schemaVersion ?? 2
  const startedAt = `${day}T12:00:00.000Z`
  const run = {
    id,
    startedAt,
    applicationRevision: options.applicationRevision,
    suite: options.suite,
    shard: options.shard,
  }
  const events: RunArchive['events'] = [
    {
      schemaVersion,
      sequence: 1,
      occurredAt: startedAt,
      type: 'run-started',
      run,
    },
  ]
  results.forEach((result, scheduleIndex) => {
    result.attempts.forEach((_, attemptIndex) => {
      events.push({
        ...scenarioFinished(result, attemptIndex),
        schemaVersion,
        sequence: events.length + 1,
        occurredAt: requiredValue(result.attempts[attemptIndex]).finishedAt,
        scheduleIndex,
      })
    })
  })
  return {
    schemaVersion,
    kind: 'run-archive',
    manifest: {
      schemaVersion,
      id,
      startedAt,
      finishedAt: `${day}T12:01:00.000Z`,
      applicationRevision: options.applicationRevision,
      suite: options.suite,
      shard: options.shard,
      state: aggregateTestResultState(results),
      results,
    },
    events,
    artifacts: (options.artifactPaths ?? []).map((path) => ({
      path,
      mediaType: 'image/png',
      content: Buffer.from(`${id}:${path}`).toString('base64'),
    })),
  }
}

function shard(index: number, total = 3): TestRunShard {
  return { index, total }
}

function threeShards(): RunArchive[] {
  return [
    archiveFor(
      'run-shard-1',
      [
        resultFor('Ignored purchase', [attemptFor('skipped')]),
        resultFor('Complete purchase', [attemptFor('passed')]),
      ],
      { shard: shard(1), applicationRevision: 'rev-1' },
    ),
    archiveFor(
      'run-shard-2',
      [
        resultFor('Pay for the order', [attemptFor('failed')]),
        resultFor('Retry the purchase', [
          attemptFor('failed', 1),
          attemptFor('passed', 2),
        ]),
      ],
      { shard: shard(2), applicationRevision: 'rev-1' },
    ),
    archiveFor(
      'run-shard-3',
      [resultFor('Review the purchase', [attemptFor('passed')])],
      { shard: shard(3), applicationRevision: 'rev-1' },
    ),
  ]
}

function counts(results: readonly TestResult[]) {
  return Object.fromEntries(
    (
      [
        'passed',
        'failed',
        'skipped',
        'infrastructure-error',
        'cancelled',
      ] as const
    ).map((state) => [
      state,
      results.filter((result) => result.state === state).length,
    ]),
  )
}

function mergeError(run: () => RunArchive): RunArchiveMergeError {
  try {
    run()
  } catch (error) {
    if (error instanceof RunArchiveMergeError) return error
    throw error
  }
  throw new Error('Expected the merge to be rejected')
}

function expectRejected(
  archives: RunArchive[],
  code: RunArchiveMergeErrorCode,
  message: string,
): void {
  const error = mergeError(() => mergeRunArchives(archives, { id: 'merged' }))
  expect(error.code).toBe(code)
  expect(error.message).toContain(message)
}

describe('mergeRunArchives', () => {
  test('merges three disjoint shard archives into the union of their Test results', () => {
    const shards = threeShards()
    const sources = shards.flatMap(({ manifest }) => manifest.results)

    const merged = mergeRunArchives(
      [shards[2], shards[0], shards[1]].map((archive) =>
        requiredValue(archive),
      ),
      {
        id: 'run-merged',
      },
    )

    expect(merged.manifest).toMatchObject({
      id: 'run-merged',
      applicationRevision: 'rev-1',
      mergedFrom: ['run-shard-1', 'run-shard-2', 'run-shard-3'],
      state: 'failed',
      startedAt: `${day}T12:00:00.000Z`,
      finishedAt: `${day}T12:01:00.000Z`,
    })
    expect(merged.manifest.shard).toBeUndefined()
    expect(merged.manifest.results).toHaveLength(sources.length)
    expect(counts(merged.manifest.results)).toEqual(counts(sources))
    expect(
      merged.manifest.results.map(({ scenario }) => scenario.name),
    ).toEqual([
      'Ignored purchase',
      'Complete purchase',
      'Pay for the order',
      'Retry the purchase',
      'Review the purchase',
    ])
    expect(
      merged.manifest.results.filter((result) => result.flaky),
    ).toMatchObject([{ scenario: { name: 'Retry the purchase' } }])
    expect(merged.events[0]).toMatchObject({
      sequence: 1,
      type: 'run-started',
      run: {
        id: 'run-merged',
        mergedFrom: ['run-shard-1', 'run-shard-2', 'run-shard-3'],
      },
    })
    expect(merged.events.map(({ sequence }) => sequence)).toEqual(
      merged.events.map((_, index) => index + 1),
    )
  })

  test('merges archives without shard coordinates in input order', () => {
    const merged = mergeRunArchives(
      [
        archiveFor('run-b', [resultFor('Second', [attemptFor('passed')])]),
        archiveFor('run-a', [resultFor('First', [attemptFor('passed')])]),
      ],
      { id: 'run-merged' },
    )

    expect(merged.manifest.mergedFrom).toEqual(['run-b', 'run-a'])
    expect(
      merged.manifest.results.map(({ scenario }) => scenario.name),
    ).toEqual(['Second', 'First'])
  })

  test('prefixes artifact paths by shard and keeps payloads one-to-one', async () => {
    const path = 'artifacts/attempt-1/step-1.png'
    const withArtifact = (id: string, index: number) => {
      const attempt = attemptFor('failed', 1, {
        steps: [
          {
            index: 0,
            startedAt: `${day}T12:00:01.000Z`,
            finishedAt: `${day}T12:00:01.000Z`,
            durationMs: 0,
            step: { keyword: 'Then', text: 'it is paid', type: 'outcome' },
            state: 'failed',
            resolvedActions: [],
            artifacts: [{ kind: 'screenshot', path, mediaType: 'image/png' }],
          },
        ],
        evidenceAvailability: unavailableEvidence().map((availability) =>
          availability.kind === 'screenshot'
            ? { ...availability, state: 'available' as const }
            : availability,
        ),
      })
      return archiveFor(id, [resultFor(`Pay ${index}`, [attempt])], {
        shard: shard(index, 2),
        artifactPaths: [path],
      })
    }

    const merged = mergeRunArchives(
      [withArtifact('run-shard-1', 1), withArtifact('run-shard-2', 2)],
      { id: 'run-merged' },
    )

    expect(merged.artifacts.map((artifact) => artifact.path)).toEqual([
      'artifacts/shard-1/attempt-1/step-1.png',
      'artifacts/shard-2/attempt-1/step-1.png',
    ])
    expect(
      merged.manifest.results.map(
        (result) =>
          result.attempts[0]?.steps[0]?.artifacts?.[0]?.path ?? 'missing',
      ),
    ).toEqual([
      'artifacts/shard-1/attempt-1/step-1.png',
      'artifacts/shard-2/attempt-1/step-1.png',
    ])
    expect(
      Buffer.from(
        requiredValue(merged.artifacts[1]).content,
        'base64',
      ).toString(),
    ).toBe(`run-shard-2:${path}`)

    const root = await tempRoot()
    try {
      const archivePath = join(root, 'merged.json')
      await Bun.write(archivePath, JSON.stringify(merged))
      expect((await readRunArchive(archivePath)).manifest.id).toBe('run-merged')
      const imported = await importRunArchive({ root, archivePath })
      expect(imported.manifest.mergedFrom).toEqual([
        'run-shard-1',
        'run-shard-2',
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('produces schema version 3 when any source archive is version 3', () => {
    const merged = mergeRunArchives(
      [
        archiveFor('run-v2', [resultFor('Old', [attemptFor('passed')])]),
        archiveFor('run-v3', [resultFor('New', [attemptFor('passed')])], {
          schemaVersion: 3,
        }),
      ],
      { id: 'run-merged' },
    )

    expect(merged.schemaVersion).toBe(3)
    expect(merged.manifest.schemaVersion).toBe(3)
  })

  test('names every rejection', () => {
    const shards = threeShards()
    const first = requiredValue(shards[0])
    const second = requiredValue(shards[1])
    const third = requiredValue(shards[2])
    expectRejected([], 'no-archives', 'at least one run archive')
    expectRejected(
      [first, first, second, third],
      'duplicate-archive',
      '"run-shard-1" is given more than once',
    )
    expectRejected(
      [
        first,
        second,
        archiveFor('run-shard-3', [], {
          shard: shard(3),
          applicationRevision: 'rev-2',
        }),
      ],
      'application-revision-mismatch',
      'found "rev-1", "rev-2"',
    )
    expectRejected(
      [archiveFor('run-a', [], { suite: 'smoke' }), archiveFor('run-b', [])],
      'suite-mismatch',
      'one suite; found "smoke", none',
    )
    expectRejected(
      [
        archiveFor('run-a', []),
        {
          ...archiveFor('run-b', []),
          manifest: {
            ...archiveFor('run-b', []).manifest,
            sourceRunId: 'run-0',
          },
        },
      ],
      'source-run-mismatch',
      'one source run',
    )
    expectRejected([first, second], 'missing-shard', 'Shard 3 of 3 is missing')
    expectRejected(
      [
        first,
        second,
        archiveFor('run-shard-3b', [], {
          shard: shard(2),
          applicationRevision: 'rev-1',
        }),
      ],
      'duplicate-shard',
      'Shard 2 of 3 appears more than once',
    )
    expectRejected(
      [
        first,
        archiveFor('run-other', [], {
          shard: shard(2, 4),
          applicationRevision: 'rev-1',
        }),
      ],
      'shard-total-mismatch',
      'different shard totals: 3, 4',
    )
    expectRejected(
      [first, archiveFor('run-plain', [], { applicationRevision: 'rev-1' })],
      'unsharded-archive',
      '"run-plain" records no shard',
    )
    expectRejected(
      [
        archiveFor('run-a', [resultFor('Same', [attemptFor('passed')])]),
        archiveFor('run-b', [resultFor('Same', [attemptFor('failed')])]),
      ],
      'duplicate-result',
      'Scenario "Same" on execution target profile "deterministic" has Test results in run archives "run-a", "run-b"',
    )
  })

  test('the same Scenario on different profiles is not a duplicate', () => {
    const merged = mergeRunArchives(
      [
        archiveFor('run-a', [resultFor('Same', [attemptFor('passed')], 'web')]),
        archiveFor('run-b', [
          resultFor('Same', [attemptFor('passed')], 'mobile'),
        ]),
      ],
      { id: 'run-merged' },
    )

    expect(merged.manifest.results).toHaveLength(2)
  })
})

describe('shared setup results', () => {
  const setupAttempt = (state: TestResultState, attempt = 1) =>
    // The per-attempt session field comes from setup Scenario support; it is
    // hand-built here because the attempt type does not declare it yet.
    Object.assign(attemptFor(state, attempt), {
      session: { role: 'setup' },
    })

  test('isSharedSetupResult reads an optional setup session role', () => {
    expect(
      isSharedSetupResult(resultFor('Plain', [attemptFor('passed')])),
    ).toBe(false)
    expect(
      isSharedSetupResult(
        resultFor('Other role', [
          Object.assign(attemptFor('passed'), { session: { role: 'main' } }),
        ]),
      ),
    ).toBe(false)
    expect(
      isSharedSetupResult(resultFor('Sign in', [setupAttempt('passed')])),
    ).toBe(true)
  })

  test('de-duplicates a setup result run in several shards, keeping the worst state', () => {
    const merged = mergeRunArchives(
      [
        archiveFor(
          'run-shard-1',
          [
            resultFor('Sign in', [setupAttempt('failed')]),
            resultFor('Checkout', [attemptFor('passed')]),
          ],
          { shard: shard(1, 2) },
        ),
        archiveFor(
          'run-shard-2',
          [
            resultFor('Sign in', [setupAttempt('passed')]),
            resultFor('Refund', [attemptFor('passed')]),
          ],
          { shard: shard(2, 2) },
        ),
      ],
      { id: 'run-merged' },
    )

    const setup = merged.manifest.results.filter(
      ({ scenario }) => scenario.name === 'Sign in',
    )
    expect(setup).toHaveLength(1)
    expect(setup[0]).toMatchObject({ state: 'failed' })
    expect(
      setup[0]?.attempts.map(({ attempt, state }) => [attempt, state]),
    ).toEqual([
      [1, 'passed'],
      [2, 'failed'],
    ])
    expect(setup[0]?.flaky).toBeUndefined()
    expect(merged.manifest.results).toHaveLength(3)
    expect(merged.manifest.state).toBe('failed')
  })

  test('a setup result that passed in every shard stays passed and not flaky', () => {
    const merged = mergeRunArchives(
      [1, 2, 3].map((index) =>
        archiveFor(
          `run-shard-${index}`,
          [resultFor('Sign in', [setupAttempt('passed')])],
          {
            shard: shard(index),
          },
        ),
      ),
      { id: 'run-merged' },
    )

    expect(merged.manifest.results).toHaveLength(1)
    expect(merged.manifest.results[0]).toMatchObject({ state: 'passed' })
    expect(merged.manifest.results[0]?.attempts).toHaveLength(3)
    expect(merged.manifest.results[0]?.flaky).toBeUndefined()
  })
})
