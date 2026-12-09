import type {
  SessionStateDescription,
  SessionStateValue,
} from '../contracts/execution-target-types'
import type { TestResultState } from '../contracts/run-evidence-types'
import {
  createSessionCipher,
  type SealedSessionState,
  type SessionCipher,
} from './session-crypto'

export const defaultSessionMaxAgeMinutes = 30

export interface SessionKey {
  name: string
  profileId: string
}

/** Metadata kept in clear next to the encrypted state. */
export interface SessionEnvelope extends SealedSessionState {
  version: 1
  sessionName: string
  profileId: string
  adapterKind: string
  capturedAt: string
  expiresAt: string
}

export interface SessionCaptureInput {
  state: SessionStateValue
  additionalData: string
  adapterKind: string
  description?: SessionStateDescription
}

export type SessionCapture = (input: SessionCaptureInput) => Promise<void>

/** Runs the setup Scenario once and returns its final state. */
export type SessionSetupRun = (
  capture: SessionCapture,
) => Promise<TestResultState>

export type SessionAcquisition =
  | { kind: 'restore'; open: () => Promise<SessionStateValue> }
  | { kind: 'unavailable'; setupState: TestResultState }
  | { kind: 'cancelled' }

export interface SessionRegistry {
  /** Runs the setup for a session; dependents acquiring the key wait for it. */
  runSetup(key: SessionKey, run: SessionSetupRun): Promise<TestResultState>
  /**
   * Waits for the setup and returns a restorable session. An expired or empty
   * session runs `refresh` once (single-flight) before it is restored.
   */
  acquire(
    key: SessionKey,
    refresh: SessionSetupRun,
    signal?: AbortSignal,
  ): Promise<SessionAcquisition>
  has(key: SessionKey): boolean
}

export interface SessionRegistryOptions {
  now?: () => Date
  /** Maximum age of a captured session; defaults to 30 minutes. */
  maxAgeMinutes?: (name: string) => number | undefined
  cipher?: SessionCipher | Promise<SessionCipher>
}

interface CapturedSession {
  envelope: SessionEnvelope
  additionalData: string
  empty: boolean
  credentialsExpireAt?: number
}

interface SetupOutcome {
  state: TestResultState
  captured?: CapturedSession
}

interface SessionEntry {
  pending: Promise<SetupOutcome>
}

function entryKey(key: SessionKey): string {
  return `${key.name}\0${key.profileId}`
}

type Waited<T> = { kind: 'settled'; value: T } | { kind: 'aborted' }

const aborted = { kind: 'aborted' } as const

function waitWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<Waited<T>> {
  const settled = promise.then((value) => ({ kind: 'settled' as const, value }))
  if (!signal) return settled
  if (signal.aborted) return Promise.resolve(aborted)
  return new Promise<Waited<T>>((resolve, reject) => {
    const onAbort = () => resolve(aborted)
    signal.addEventListener('abort', onAbort, { once: true })
    settled
      .finally(() => signal.removeEventListener('abort', onAbort))
      .then(resolve, reject)
  })
}

/**
 * Creates a run-scoped session registry. Captured state is sealed with
 * AES-256-GCM under a per-registry, non-extractable key and kept only in
 * memory; plaintext exists only inside `open()`.
 */
export function createSessionRegistry(
  options: SessionRegistryOptions = {},
): SessionRegistry {
  const now = options.now ?? (() => new Date())
  const cipher = Promise.resolve(options.cipher ?? createSessionCipher())
  const entries = new Map<string, SessionEntry>()

  const maxAgeMs = (name: string) =>
    (options.maxAgeMinutes?.(name) ?? defaultSessionMaxAgeMinutes) * 60_000

  async function capture(
    key: SessionKey,
    input: SessionCaptureInput,
  ): Promise<CapturedSession> {
    const capturedAt = now()
    const sealed = await (await cipher).seal(input.state, input.additionalData)
    const captured: CapturedSession = {
      envelope: {
        version: 1,
        sessionName: key.name,
        profileId: key.profileId,
        adapterKind: input.adapterKind,
        capturedAt: capturedAt.toISOString(),
        expiresAt: new Date(
          capturedAt.getTime() + maxAgeMs(key.name),
        ).toISOString(),
        ...sealed,
      },
      additionalData: input.additionalData,
      empty: input.description?.empty ?? false,
    }
    if (input.description?.expiresAt !== undefined) {
      captured.credentialsExpireAt = input.description.expiresAt
    }
    return captured
  }

  async function execute(
    key: SessionKey,
    run: SessionSetupRun,
  ): Promise<SetupOutcome> {
    let captured: CapturedSession | undefined
    let state: TestResultState
    try {
      state = await run(async (input) => {
        captured = await capture(key, input)
      })
    } catch {
      state = 'infrastructure-error'
    }
    return state === 'passed' && captured ? { state, captured } : { state }
  }

  function isExpired(captured: CapturedSession): boolean {
    const current = now().getTime()
    return (
      captured.empty ||
      current >= Date.parse(captured.envelope.expiresAt) ||
      (captured.credentialsExpireAt !== undefined &&
        current >= captured.credentialsExpireAt)
    )
  }

  function restorable(captured: CapturedSession): SessionAcquisition {
    return {
      kind: 'restore',
      open: async () =>
        (await cipher).open(captured.envelope, captured.additionalData),
    }
  }

  return {
    runSetup(key, run) {
      const pending = execute(key, run)
      entries.set(entryKey(key), { pending })
      return pending.then((outcome) => outcome.state)
    },
    has(key) {
      return entries.has(entryKey(key))
    },
    async acquire(key, refresh, signal) {
      const entry = entries.get(entryKey(key))
      if (!entry) {
        throw new Error(
          `Session "${key.name}" has no setup Scenario scheduled for execution target profile "${key.profileId}"`,
        )
      }
      const pending = entry.pending
      const waited = await waitWithSignal(pending, signal)
      if (waited.kind === 'aborted') return { kind: 'cancelled' }
      const outcome = waited.value
      if (!outcome.captured) {
        return { kind: 'unavailable', setupState: outcome.state }
      }
      if (!isExpired(outcome.captured)) return restorable(outcome.captured)
      if (entry.pending === pending) entry.pending = execute(key, refresh)
      const waitedRefresh = await waitWithSignal(entry.pending, signal)
      if (waitedRefresh.kind === 'aborted') return { kind: 'cancelled' }
      const refreshed = waitedRefresh.value
      return refreshed.captured
        ? restorable(refreshed.captured)
        : { kind: 'unavailable', setupState: refreshed.state }
    },
  }
}
