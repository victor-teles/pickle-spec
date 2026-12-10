import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finalScenarioAttempt, type TestResult } from '@pickle-spec/runner'
import { afterEach, expect, test } from 'vitest'
import { z } from 'zod'
import {
  createSessionProject,
  fileContains,
  removeSessionProject,
  reporterResults,
  runPickle,
  type SessionProject,
} from '../sessions/session-fixture'
import {
  configFileName,
  configModule,
  readConfigFile,
} from '../../support/config-file'

/**
 * Plan 012 (C1) evidence: entries recorded in one checkout replay with zero
 * model inference in another checkout at a different path that shares the
 * projectId; CI defaults to read-only; strict mode names why it failed; and
 * the committable files never hold the typed secret.
 */

const projectId = 'portable-sessions-app'
const projects: SessionProject[] = []

afterEach(async () => {
  await Promise.all(projects.splice(0).map(removeSessionProject))
})

async function sessionProject(): Promise<SessionProject> {
  const project = await createSessionProject()
  projects.push(project)
  const configPath = join(project.root, configFileName)
  const config = z
    .record(z.string(), z.json())
    .parse(await readConfigFile(configPath))
  // No applicationRevision: entries replay on any revision by default.
  const { applicationRevision: _revision, ...rest } = config
  await Bun.write(configPath, configModule({ ...rest, projectId }))
  return project
}

/** A second checkout at another path: only the committed files, a fresh home. */
async function cloneCheckout(source: SessionProject): Promise<SessionProject> {
  const root = await mkdtemp(join(tmpdir(), 'pickle-portable-checkout-b-'))
  const pickleHome = await mkdtemp(join(tmpdir(), 'pickle-portable-home-b-'))
  const logDirectory = await mkdtemp(join(tmpdir(), 'pickle-portable-log-b-'))
  for (const path of [
    'features',
    configFileName,
    'pickle.extensions.ts',
    '.pickle/cache',
  ]) {
    await cp(join(source.root, path), join(root, path), { recursive: true })
  }
  const clone: SessionProject = {
    ...source,
    root,
    pickleHome,
    logDirectory,
    signInLog: join(logDirectory, 'sign-ins.log'),
    modelInputLog: join(logDirectory, 'model-input.log'),
    directories: [root, pickleHome, logDirectory],
  }
  projects.push(clone)
  return clone
}

async function cacheFiles(
  project: SessionProject,
): Promise<Map<string, string>> {
  const directory = join(project.root, '.pickle', 'cache')
  const files = new Map<string, string>()
  for (const name of (await readdir(directory)).toSorted()) {
    files.set(name, await readFile(join(directory, name), 'utf8'))
  }
  return files
}

async function modelCalls(project: SessionProject): Promise<number> {
  const file = Bun.file(project.modelInputLog)
  if (!(await file.exists())) return 0
  return (await file.text()).split('\n').filter(Boolean).length
}

function attemptOf(results: readonly TestResult[], name: string) {
  const result = results.find((candidate) => candidate.scenario.name === name)
  if (!result) throw new Error(`Missing result for ${name}`)
  return finalScenarioAttempt(result)
}

const changedScenario = 'Administrator sees invoices'

async function changeOneScenario(project: SessionProject): Promise<void> {
  const path = join(project.root, 'features/administration.feature')
  const source = await readFile(path, 'utf8')
  await Bun.write(
    path,
    source.replace(
      'Then the invoices table is visible',
      'Then the invoices table is still visible',
    ),
  )
}

test('replays a shared cache in another checkout and protects it in CI', async () => {
  const checkoutA = await sessionProject()

  // Record in checkout A. CI is set by the fixture, so writing is explicit.
  const recorded = await runPickle(checkoutA, [
    'run',
    '--reporter',
    'ndjson',
    '--cache-mode',
    'read-write',
  ])
  expect(recorded.exitCode, recorded.stderr).toBe(0)
  const recordedResults = reporterResults(recorded.stdout)
  expect(recordedResults).toHaveLength(4)
  for (const result of recordedResults) {
    expect(finalScenarioAttempt(result)).toMatchObject({
      state: 'passed',
      cacheWrite: 'saved',
    })
  }
  expect(await modelCalls(checkoutA)).toBeGreaterThan(0)
  const committed = await cacheFiles(checkoutA)
  expect(committed.size).toBe(4)

  // Replay in checkout B at another path, with an empty local cache.
  const checkoutB = await cloneCheckout(checkoutA)
  expect(checkoutB.root).not.toBe(checkoutA.root)
  const replayed = await runPickle(checkoutB, [
    'run',
    '--reporter',
    'ndjson',
    '--cache-mode',
    'strict',
  ])
  expect(replayed.exitCode, replayed.stderr).toBe(0)
  for (const result of reporterResults(replayed.stdout)) {
    expect(finalScenarioAttempt(result)).toMatchObject({
      state: 'passed',
      executionMode: 'replay',
      inferenceCount: 0,
      cacheOutcome: 'hit',
    })
  }
  expect(await modelCalls(checkoutB)).toBe(0)
  expect(await cacheFiles(checkoutB)).toEqual(committed)

  // CI default is read-only: a changed Scenario runs Adaptive and reports
  // the entry it would write, but the shared files stay byte-identical.
  await changeOneScenario(checkoutB)
  const readOnly = await runPickle(checkoutB, ['run', '--reporter', 'ndjson'])
  expect(readOnly.exitCode, readOnly.stderr).toBe(0)
  expect(
    attemptOf(reporterResults(readOnly.stdout), changedScenario),
  ).toMatchObject({
    state: 'passed',
    executionMode: 'adaptive',
    cacheOutcome: 'miss',
    cacheWrite: 'would-update',
  })
  expect(await cacheFiles(checkoutB)).toEqual(committed)

  // Strict mode fails the stale Scenario with a named reason.
  const strict = await runPickle(checkoutB, [
    'run',
    '--reporter',
    'ndjson',
    '--cache-mode',
    'strict',
  ])
  expect(strict.exitCode).toBe(1)
  expect(
    attemptOf(reporterResults(strict.stdout), changedScenario),
  ).toMatchObject({
    state: 'failed',
    failureKind: 'cache-miss',
    inferenceCount: 0,
    replayStop: { reason: 'missing-entry' },
  })
  expect(await cacheFiles(checkoutB)).toEqual(committed)

  // The committable files never hold the typed secret.
  for (const project of [checkoutA, checkoutB]) {
    for (const name of (await cacheFiles(project)).keys()) {
      const path = join(project.root, '.pickle', 'cache', name)
      expect(await fileContains(path, checkoutA.sentinel)).toBe(false)
    }
  }
  expect([...committed.values()].join('\n')).toContain('ADMIN_PASSWORD')
})

test('without a projectId another checkout never replays the entries', async () => {
  const checkoutA = await sessionProject()
  const recorded = await runPickle(checkoutA, [
    'run',
    '--reporter',
    'ndjson',
    '--cache-mode',
    'read-write',
  ])
  expect(recorded.exitCode, recorded.stderr).toBe(0)
  const checkoutB = await cloneCheckout(checkoutA)
  const configPath = join(checkoutB.root, configFileName)
  const config = z
    .record(z.string(), z.json())
    .parse(await readConfigFile(configPath))
  const { projectId: _projectId, ...checkoutConfig } = config
  await Bun.write(configPath, configModule(checkoutConfig))
  await rm(join(checkoutB.root, '.pickle'), { recursive: true })
  await cp(join(checkoutA.root, '.pickle'), join(checkoutB.root, '.pickle'), {
    recursive: true,
  })

  const strict = await runPickle(checkoutB, [
    'run',
    '--reporter',
    'ndjson',
    '--cache-only',
  ])

  expect(strict.exitCode).toBe(1)
  for (const result of reporterResults(strict.stdout)) {
    expect(finalScenarioAttempt(result)).toMatchObject({
      inferenceCount: 0,
    })
  }
  expect(await modelCalls(checkoutB)).toBe(0)
})
