import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  type ExplorationRecord,
  explorationRecordOf,
  explorationRecordSchema,
  findingConfirmationStatus,
  findingProposalRequest,
  readRunArchive,
  type TestResult,
  testRunManifestSchema,
} from '../../../index'
import { requiredValue } from '../../../src/required-value'
import {
  importRunArchive,
  openTestRunStore,
  passedResult,
  scenarioFinished,
  tempRoot,
  writeRunArchive,
} from '../exports/archive/fixtures'

const record: ExplorationRecord = {
  version: 1,
  goal: 'cart',
  baseUrl: 'http://localhost:3000',
  stopReason: 'agent-done',
  maxSteps: 20,
  timeoutMs: 300_000,
  findings: [
    {
      id: 'f1',
      title: 'Cart count ignores the second notebook',
      severity: 'high',
      expected: 'The cart shows "2 items"',
      actual: 'The cart shows "1 item"',
      url: 'http://localhost:3000/',
      stepsToReproduce: ['Open /', 'Add the notebook to the cart'],
      stepIndex: 1,
    },
  ],
}

function explorationResult(): TestResult {
  const result = passedResult()
  const attempt = requiredValue(result.attempts[0])
  return {
    ...result,
    specification: { name: 'Exploration', uri: 'pickle:explore' },
    scenario: { id: 'explore-cart', name: 'Explore: cart' },
    attempts: [{ ...attempt, exploration: record }],
  }
}

function withState(
  result: TestResult,
  state: TestResult['state'],
  setup = false,
): TestResult {
  const attempt = requiredValue(result.attempts[0])
  return {
    ...result,
    state,
    attempts: [
      {
        ...attempt,
        state,
        session: setup
          ? { name: 'admin', role: 'setup', outcome: 'captured' }
          : undefined,
      },
    ],
  }
}

test('exploration marker and findings record round-trip through the store, index, and archive', async () => {
  const sourceRoot = await tempRoot()
  const targetRoot = await tempRoot()
  try {
    const store = openTestRunStore({
      root: sourceRoot,
      createId: () => 'run-explore-1',
      now: () => new Date('2026-08-15T12:00:00.000Z'),
    })
    const run = await store.create({
      exploration: { role: 'explore' },
      evidencePersistence: 'always',
    })
    await run.append(scenarioFinished(explorationResult()))
    const manifest = await run.materialize()
    expect(manifest.exploration).toEqual({ role: 'explore' })
    expect(explorationRecordOf(manifest)).toEqual(record)
    expect(
      (await (await store.open(run.id)).materialize()).exploration,
    ).toEqual({ role: 'explore' })
    const [summary] = await store.list()
    expect(summary?.exploration).toEqual({ role: 'explore' })

    const archivePath = join(sourceRoot, 'explore.json')
    await writeRunArchive({
      root: sourceRoot,
      runId: run.id,
      outputPath: archivePath,
    })
    const archive = await readRunArchive(archivePath)
    expect(explorationRecordOf(archive.manifest)).toEqual(record)
    const imported = await importRunArchive({ root: targetRoot, archivePath })
    expect(imported.manifest.exploration).toEqual({ role: 'explore' })
  } finally {
    await rm(sourceRoot, { recursive: true, force: true })
    await rm(targetRoot, { recursive: true, force: true })
  }
})

test('a manifest written before explorations existed still parses, and older readers strip the new fields', () => {
  const legacy = {
    schemaVersion: 2,
    id: 'run-legacy',
    startedAt: '2026-08-15T12:00:00.000Z',
    finishedAt: '2026-08-15T12:00:01.000Z',
    state: 'passed',
    results: [passedResult()],
  }
  expect(testRunManifestSchema.parse(legacy).exploration).toBeUndefined()
  expect(
    testRunManifestSchema.safeParse({
      ...legacy,
      exploration: { role: 'confirm' },
    }).success,
  ).toBe(false)
})

test('the --changed-since hint records only the ref and the path count, and stays optional', () => {
  const hinted: ExplorationRecord = {
    ...record,
    changedSince: { ref: 'origin/main', pathCount: 73 },
  }
  expect(explorationRecordSchema.parse(hinted)).toEqual(hinted)
  expect(explorationRecordSchema.parse(record).changedSince).toBeUndefined()
  expect(
    explorationRecordSchema.safeParse({
      ...record,
      changedSince: { ref: '', pathCount: 1 },
    }).success,
  ).toBe(false)
  expect(
    explorationRecordSchema.safeParse({
      ...record,
      changedSince: { ref: 'main', pathCount: -1 },
    }).success,
  ).toBe(false)
})

test('a confirmation run confirms a finding only when the proposal fails and setups pass', () => {
  const base = {
    finishedAt: '2026-08-15T12:00:01.000Z',
  }
  const proposal = passedResult()
  expect(
    findingConfirmationStatus({
      ...base,
      results: [withState(proposal, 'failed')],
    }),
  ).toBe('confirmed')
  expect(
    findingConfirmationStatus({
      ...base,
      results: [withState(proposal, 'passed')],
    }),
  ).toBe('not-reproduced')
  expect(
    findingConfirmationStatus({
      ...base,
      results: [
        withState(proposal, 'failed', true),
        withState(proposal, 'failed'),
      ],
    }),
  ).toBe('inconclusive')
  expect(
    findingConfirmationStatus({
      ...base,
      results: [withState(proposal, 'infrastructure-error')],
    }),
  ).toBe('inconclusive')
  expect(
    findingConfirmationStatus({ results: [withState(proposal, 'failed')] }),
  ).toBe('running')
})

test('the proposal request asks for a failing Scenario and names the session, never its state', () => {
  const finding = requiredValue(record.findings[0])
  const request = findingProposalRequest(finding, { session: 'admin' })
  expect(request).toContain('must fail while the problem exists')
  expect(request).toContain('1. Open /')
  expect(request).toContain('Expected: The cart shows "2 items"')
  expect(request).toContain('@pickle:session:admin')
})
