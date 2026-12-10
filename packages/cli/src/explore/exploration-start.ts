import type { RunEvent } from '@pickle-spec/runner'
import { sessionNamePattern } from '@pickle-spec/spec'
import {
  defaultExplorationMaxSteps,
  defaultExplorationTimeoutMs,
} from '@pickle-spec/web'
import type { PickleConfig } from '../configuration/config'
import { ChangedSinceError, validateChangedSinceRef } from '../changed-paths'
import { acquireExplorationLock } from './exploration-lock'
import {
  type ExplorationRunOutcome,
  runExplorationRun,
} from './exploration-run'
import { resolveExplorationTarget } from './exploration-target'

/** Bounds for explorations started from Studio or MCP. */
export const startedExplorationMaxSteps = 100
export const startedExplorationMinTimeoutMs = 1_000
export const startedExplorationMaxTimeoutMs = 3_600_000

/** What Studio and MCP may ask for. There is no remote override. */
export interface ExplorationStartRequest {
  goal?: string
  profile?: string
  session?: string
  maxSteps?: number
  timeoutMs?: number
  changedSince?: string
}

export type ExplorationStartRefusal = 'busy' | 'remote' | 'invalid'

/** A start that was refused before any run, model call, or browser. */
export class ExplorationStartError extends Error {
  override name = 'ExplorationStartError'
  constructor(
    readonly reason: ExplorationStartRefusal,
    message: string,
  ) {
    super(message)
  }
}

export interface ExplorationStartInput {
  root: string
  /** Configuration with stored credentials already resolved. */
  config: PickleConfig
  request: ExplorationStartRequest
  extensionsPath?: string
  signal?: AbortSignal
  onEvent?: (event: RunEvent) => void | Promise<void>
  onRunCreated?: (runId: string) => void | Promise<void>
}

export interface StartedExploration {
  id: string
  /** Settles when the exploration run is finalized; rejects when it could not run. */
  done: Promise<ExplorationRunOutcome>
}

function boundedInteger(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
  name: string,
): number {
  const resolved = value ?? fallback
  if (!Number.isInteger(resolved) || resolved < minimum || resolved > maximum) {
    throw new ExplorationStartError(
      'invalid',
      `${name} must be a whole number from ${minimum} to ${maximum}.`,
    )
  }
  return resolved
}

function checkedTarget(config: PickleConfig, profile: string | undefined) {
  let target
  try {
    target = resolveExplorationTarget(config, {
      profileId: profile,
      allowRemote: true,
    })
  } catch (error) {
    throw new ExplorationStartError(
      'invalid',
      error instanceof Error ? error.message : String(error),
    )
  }
  if (target.remote) {
    throw new ExplorationStartError(
      'remote',
      `The base URL of profile "${target.profileId}" (${target.modelBaseUrl}) is not a local address. ` +
        'Studio and MCP explore only localhost, 127.0.0.0/8, and ::1. Start the application locally, ' +
        'or run pickle explore --allow-remote from a terminal.',
    )
  }
  return target
}

function checkedChangedSince(ref: string | undefined): string | undefined {
  if (ref === undefined) return undefined
  try {
    return validateChangedSinceRef(ref)
  } catch (error) {
    throw new ExplorationStartError(
      'invalid',
      error instanceof Error ? error.message : String(error),
    )
  }
}

/**
 * Starts `pickle explore` for Studio and MCP and resolves with the run id as
 * soon as the run exists. It runs the CLI's code path (`runExplorationRun`)
 * with the D2 local-only guard and no remote override, and claims the
 * project's exploration slot so a second start is refused while one runs.
 */
export async function startExploration(
  input: ExplorationStartInput,
): Promise<StartedExploration> {
  const { request } = input
  const maxSteps = boundedInteger(
    request.maxSteps,
    defaultExplorationMaxSteps,
    1,
    startedExplorationMaxSteps,
    'maxSteps',
  )
  const timeoutMs = boundedInteger(
    request.timeoutMs,
    defaultExplorationTimeoutMs,
    startedExplorationMinTimeoutMs,
    startedExplorationMaxTimeoutMs,
    'timeoutMs',
  )
  if (
    request.session !== undefined &&
    !sessionNamePattern.test(request.session)
  ) {
    throw new ExplorationStartError(
      'invalid',
      'session must be a session name of letters, digits, hyphens, or underscores.',
    )
  }
  const target = checkedTarget(input.config, request.profile)
  const changedSince = checkedChangedSince(request.changedSince)
  const lock = await acquireExplorationLock(input.root)
  if (!lock) {
    throw new ExplorationStartError(
      'busy',
      'Another exploration is running for this project. Wait for it to finish or cancel it.',
    )
  }
  const created = Promise.withResolvers<string>()
  const done = runExplorationRun({
    root: input.root,
    config: input.config,
    goal: request.goal?.trim() || undefined,
    profileId: target.profileId,
    session: request.session,
    maxSteps,
    timeoutMs,
    allowRemote: false,
    changedSince,
    extensionsPath: input.extensionsPath,
    signal: input.signal,
    onEvent: input.onEvent,
    async onRunCreated(runId) {
      created.resolve(runId)
      await input.onRunCreated?.(runId)
    },
  }).finally(() => lock.release())
  // Rejections before the run exists surface from the start call instead.
  done.catch((error) => created.reject(error))
  let id: string
  try {
    id = await created.promise
  } catch (error) {
    if (error instanceof ChangedSinceError) {
      throw new ExplorationStartError('invalid', error.message)
    }
    throw error
  }
  return { id, done }
}
