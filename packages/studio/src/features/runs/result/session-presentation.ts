import type { ScenarioAttempt, TestResult } from '@pickle-spec/runner'
import type { StudioRunSnapshot } from '../../../server/contracts'
import { locationFromResult } from './live-result-projection'
import type { ResultInspectionLocation } from './result-inspection'

export const sessionRefreshLabel = 'Session expired; setup ran again'

/** Short label for the results table: a setup badge or a skip reason. */
export function sessionRowLabel(
  attempt: ScenarioAttempt,
):
  | { kind: 'setup'; text: string }
  | { kind: 'reason'; text: string }
  | undefined {
  const session = attempt.session
  if (!session) return undefined
  if (session.role === 'setup') {
    return { kind: 'setup', text: `Setup · ${session.name}` }
  }
  if (session.outcome === 'setup-failed' && attempt.message) {
    return { kind: 'reason', text: attempt.message }
  }
  return undefined
}

function setupResultFor(
  snapshot: StudioRunSnapshot,
  sessionName: string,
  profileId: string,
): TestResult | undefined {
  return snapshot.manifest?.results.find(
    (result) =>
      result.executionTargetProfile.id === profileId &&
      result.attempts.some(
        (attempt) =>
          attempt.session?.role === 'setup' &&
          attempt.session.name === sessionName,
      ),
  )
}

export type SessionContext =
  | { kind: 'setup'; text: string; refresh: boolean }
  | {
      kind: 'dependent'
      prefix: string
      suffix: string
      setupName?: string
      setupLocation?: ResultInspectionLocation
    }

/**
 * Describes how an attempt used a session: the setup it ran for, the setup
 * whose session it reused, or the setup that did not pass.
 */
export function sessionContext(
  snapshot: StudioRunSnapshot,
  result: TestResult,
  attempt: ScenarioAttempt,
): SessionContext | undefined {
  const session = attempt.session
  if (!session) return undefined
  if (session.role === 'setup') {
    return {
      kind: 'setup',
      text: `Setup for session ${session.name}`,
      refresh: session.trigger === 'expired',
    }
  }
  const setup = setupResultFor(
    snapshot,
    session.name,
    result.executionTargetProfile.id,
  )
  const setupAttempt = setup?.attempts.at(-1)
  const setupLocation =
    setup && setupAttempt
      ? locationFromResult(
          setup.specification.uri,
          snapshot.id,
          setup,
          setupAttempt,
        )
      : undefined
  const failed = session.outcome === 'setup-failed'
  return {
    kind: 'dependent',
    prefix: failed
      ? 'Not run: setup Scenario'
      : `Reused session ${session.name} from`,
    suffix: failed ? 'did not pass' : '',
    setupName: setup?.scenario.name,
    setupLocation,
  }
}
