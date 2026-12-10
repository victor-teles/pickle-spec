import { finalScenarioAttempt, type TestResult } from '@pickle-spec/runner'
import { afterEach, describe, expect, test } from 'vitest'
import {
  createSessionProject,
  dependentNames,
  persistedRunIds,
  removeSessionProject,
  reporterResults,
  runPickle,
  type SessionProject,
  setupName,
  signInCount,
} from './session-fixture'

const projects: SessionProject[] = []

afterEach(async () => {
  await Promise.all(projects.splice(0).map(removeSessionProject))
})

async function project(
  config?: Parameters<typeof createSessionProject>[0],
): Promise<SessionProject> {
  const created = await createSessionProject(config)
  projects.push(created)
  return created
}

function byText(left: string, right: string): number {
  return left.localeCompare(right)
}

function byName(results: readonly TestResult[], name: string): TestResult {
  const result = results.find((candidate) => candidate.scenario.name === name)
  if (!result) throw new Error(`Result for "${name}" is missing`)
  return result
}

function sessionOf(result: TestResult) {
  return finalScenarioAttempt(result).session
}

describe('setup Scenarios and session reuse', () => {
  test.each([1, 3])(
    'runs the setup once for three dependents at concurrency %i',
    async (concurrency) => {
      const sessions = await project()

      const run = await runPickle(sessions, [
        'run',
        '--reporter',
        'ndjson',
        '--concurrency',
        String(concurrency),
      ])
      const results = reporterResults(run.stdout)

      expect(run.stderr).toBe('')
      expect(run.exitCode).toBe(0)
      expect(await signInCount(sessions)).toBe(1)
      expect(results).toHaveLength(4)
      expect(results.map(({ state }) => state)).toEqual([
        'passed',
        'passed',
        'passed',
        'passed',
      ])
      expect(sessionOf(byName(results, setupName))).toEqual({
        name: 'admin',
        role: 'setup',
        outcome: 'captured',
      })
      for (const name of dependentNames) {
        expect(sessionOf(byName(results, name))).toEqual({
          name: 'admin',
          role: 'dependent',
          outcome: 'restored',
        })
      }
      expect(run.stdout).not.toContain(sessions.sentinel)
    },
    60_000,
  )

  test('a dependent selected by name runs with its setup', async () => {
    const sessions = await project()

    const run = await runPickle(sessions, [
      'run',
      '--reporter',
      'ndjson',
      '--scenario',
      dependentNames[1] ?? '',
    ])
    const results = reporterResults(run.stdout)

    expect(run.exitCode).toBe(0)
    expect(
      results.map(({ scenario }) => scenario.name).toSorted(byText),
    ).toEqual([setupName, ...dependentNames.slice(1, 2)].toSorted(byText))
    expect(await signInCount(sessions)).toBe(1)
  }, 60_000)

  test('a failed setup skips its dependents and a failures rerun selects them all again', async () => {
    const sessions = await project()

    const failed = await runPickle(
      sessions,
      ['run', '--reporter', 'ndjson', '--concurrency', '3'],
      { PICKLE_SESSION_FAIL_SIGN_IN: 'true' },
    )
    const failedResults = reporterResults(failed.stdout)

    expect(failed.exitCode).toBe(1)
    expect(byName(failedResults, setupName).state).toBe('failed')
    for (const name of dependentNames) {
      const dependent = byName(failedResults, name)
      expect(dependent.state).toBe('skipped')
      expect(finalScenarioAttempt(dependent).message).toBe(
        `Setup Scenario "${setupName}" for session "admin" did not pass (failed).`,
      )
      expect(sessionOf(dependent)).toEqual({
        name: 'admin',
        role: 'dependent',
        outcome: 'setup-failed',
      })
    }

    const [sourceRunId] = await persistedRunIds(sessions)
    const rerun = await runPickle(sessions, [
      'run',
      '--reporter',
      'ndjson',
      '--rerun',
      sourceRunId ?? '',
      '--failures',
    ])
    const rerunResults = reporterResults(rerun.stdout)

    expect(rerun.exitCode).toBe(0)
    expect(
      rerunResults.map(({ scenario }) => scenario.name).toSorted(),
    ).toEqual([setupName, ...dependentNames].toSorted())
    expect(rerunResults.every(({ state }) => state === 'passed')).toBe(true)
    expect(await signInCount(sessions)).toBe(1)
  }, 60_000)

  test('an expired session runs the setup again before the next dependent', async () => {
    const sessions = await project()

    const run = await runPickle(
      sessions,
      ['run', '--reporter', 'ndjson', '--concurrency', '1'],
      {
        PICKLE_SESSION_COOKIE_SECONDS: '1',
        PICKLE_SESSION_STEP_DELAY_MS: '1200',
      },
    )
    const results = reporterResults(run.stdout)
    const setup = byName(results, setupName)

    expect(run.exitCode).toBe(0)
    expect(await signInCount(sessions)).toBeGreaterThanOrEqual(2)
    expect(results).toHaveLength(4)
    expect(results.every(({ state }) => state === 'passed')).toBe(true)
    expect(setup.flaky).not.toBe(true)
    expect(setup.attempts.length).toBeGreaterThanOrEqual(2)
    expect(setup.attempts[0]?.session).toEqual({
      name: 'admin',
      role: 'setup',
      outcome: 'captured',
    })
    expect(setup.attempts.at(-1)?.session).toEqual({
      name: 'admin',
      role: 'setup',
      outcome: 'captured',
      trigger: 'expired',
    })
  }, 60_000)

  test('a profile without session support reports the design error', async () => {
    const sessions = await project({
      executionTargetProfiles: { kiosk: { adapter: 'kiosk' } },
    })

    const run = await runPickle(sessions, ['run', '--reporter', 'ndjson'])

    expect(run.exitCode).not.toBe(0)
    expect(run.stderr).toContain(
      'Execution target profile "kiosk" (adapter "kiosk") does not support session reuse',
    )
    expect(run.stderr).toContain(
      'Session reuse is available for web profiles only.',
    )
    expect(await signInCount(sessions)).toBe(0)
  }, 60_000)
})
