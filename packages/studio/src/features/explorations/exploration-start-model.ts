import type {
  StudioProject,
  StudioWebProfile,
} from '../project/project.contracts'
import type { StudioExplorationStartRequest } from './exploration.contracts'
import {
  explorationStartLimits,
  explorationStartRequestSchema,
  maximumExplorationModelCalls,
} from './exploration.schemas'

/** The Explore dialog's fields as typed. */
export interface ExplorationStartForm {
  goal: string
  profile: string
  session: string
  maxSteps: string
  timeoutMinutes: string
  changedSince: string
}

export interface ExplorationProfileChoice {
  id: string
  baseUrl: string
  /** Studio explores only local addresses; remote ones stay CLI-only. */
  local: boolean
}

const minuteMs = 60_000

function loopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '::1') return true
  const octets = host.split('.')
  return (
    octets.length === 4 &&
    octets[0] === '127' &&
    octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
  )
}

/** Mirrors the CLI's D2 guard for display; the server enforces it. */
export function isLocalBaseUrl(baseUrl: string): boolean {
  try {
    return loopbackHost(new URL(baseUrl).hostname)
  } catch {
    return false
  }
}

export function explorationProfileChoices(
  project: Pick<StudioProject, 'webProfiles'>,
): ExplorationProfileChoice[] {
  return (project.webProfiles ?? []).map((profile: StudioWebProfile) => ({
    id: profile.id,
    baseUrl: profile.baseUrl,
    local: isLocalBaseUrl(profile.baseUrl),
  }))
}

export function initialExplorationForm(
  choices: readonly ExplorationProfileChoice[],
): ExplorationStartForm {
  const preferred = choices.find((choice) => choice.local) ?? choices[0]
  return {
    goal: '',
    profile: preferred?.id ?? '',
    session: '',
    maxSteps: String(explorationStartLimits.maxSteps.default),
    timeoutMinutes: String(explorationStartLimits.timeoutMs.default / minuteMs),
    changedSince: '',
  }
}

function wholeNumber(value: string): number | undefined {
  const trimmed = value.trim()
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined
}

/** The model-call budget shown before starting: up to two calls per step. */
export interface ExplorationBudget {
  maxSteps?: number
  maxModelCalls?: number
  timeoutMinutes?: number
}

export function explorationBudget(
  form: ExplorationStartForm,
): ExplorationBudget {
  const maxSteps = wholeNumber(form.maxSteps)
  const timeoutMinutes = wholeNumber(form.timeoutMinutes)
  return {
    maxSteps,
    maxModelCalls:
      maxSteps === undefined
        ? undefined
        : maximumExplorationModelCalls(maxSteps),
    timeoutMinutes,
  }
}

export type ExplorationStartValidation =
  | { kind: 'ready'; request: StudioExplorationStartRequest }
  | { kind: 'unconfirmed' }
  | { kind: 'invalid'; message: string }

/**
 * Builds the start request. Without the explicit confirmation there is no
 * request at all, so nothing can start the exploration by accident.
 */
export function explorationStartRequest(
  form: ExplorationStartForm,
  choices: readonly ExplorationProfileChoice[],
  confirmed: boolean,
): ExplorationStartValidation {
  const choice = choices.find((candidate) => candidate.id === form.profile)
  if (!choice) {
    return {
      kind: 'invalid',
      message: 'Choose a web profile with a base URL to explore.',
    }
  }
  if (!choice.local) {
    return {
      kind: 'invalid',
      message: `${choice.baseUrl} is not a local address. Studio explores only localhost; use pickle explore --allow-remote from a terminal.`,
    }
  }
  const budget = explorationBudget(form)
  const timeoutMs =
    budget.timeoutMinutes === undefined
      ? undefined
      : budget.timeoutMinutes * minuteMs
  const parsed = explorationStartRequestSchema.safeParse({
    confirm: true,
    goal: form.goal.trim() || undefined,
    profile: choice.id,
    session: form.session.trim() || undefined,
    maxSteps: budget.maxSteps ?? Number.NaN,
    timeoutMs: timeoutMs ?? Number.NaN,
    changedSince: form.changedSince.trim() || undefined,
  })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = issue?.path[0]
    if (field === 'maxSteps') {
      return {
        kind: 'invalid',
        message: `Max steps must be a whole number from ${explorationStartLimits.maxSteps.min} to ${explorationStartLimits.maxSteps.max}.`,
      }
    }
    if (field === 'timeoutMs') {
      return {
        kind: 'invalid',
        message: `The time limit must be a whole number of minutes from 1 to ${explorationStartLimits.timeoutMs.max / minuteMs}.`,
      }
    }
    return { kind: 'invalid', message: issue?.message ?? 'Check the fields.' }
  }
  if (!confirmed) return { kind: 'unconfirmed' }
  return { kind: 'ready', request: parsed.data }
}
