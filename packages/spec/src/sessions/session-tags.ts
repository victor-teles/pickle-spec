import { idPattern } from '../identity/identity-core'

export const setupTagPrefix = '@pickle:setup:'
export const sessionTagPrefix = '@pickle:session:'
export const sessionNamePattern = idPattern

export type ScenarioSessionRole = 'setup' | 'dependent'

export interface ScenarioSession {
  role: ScenarioSessionRole
  name: string
}

export type ScenarioSessionTags =
  | ScenarioSession
  | { error: string }
  | undefined

function tagValues(tags: readonly string[], prefix: string): string[] {
  return [
    ...new Set(
      tags
        .filter((tag) => tag.startsWith(prefix))
        .map((tag) => tag.slice(prefix.length)),
    ),
  ]
}

function malformedName(names: readonly string[]): string | undefined {
  return names.find((name) => !sessionNamePattern.test(name))
}

/**
 * Reads the session role of a Scenario from its inherited tags.
 * `@pickle:setup:<name>` marks the setup Scenario and `@pickle:session:<name>`
 * marks a dependent that reuses the captured session.
 */
export function sessionOf(tags: readonly string[]): ScenarioSessionTags {
  const setups = tagValues(tags, setupTagPrefix)
  const sessions = tagValues(tags, sessionTagPrefix)
  if (setups.length === 0 && sessions.length === 0) return undefined
  const malformed = malformedName([...setups, ...sessions])
  if (malformed !== undefined) {
    return {
      error: `has a malformed session name "${malformed}". Use letters, numbers, underscores, or hyphens`,
    }
  }
  if (setups.length > 0 && sessions.length > 0) {
    return {
      error:
        'is a setup Scenario and also reuses a session. Setup Scenarios cannot depend on another session',
    }
  }
  if (setups.length > 1) {
    return {
      error: `sets up more than one session (${setups.join(', ')}). Keep one ${setupTagPrefix} tag`,
    }
  }
  if (sessions.length > 1) {
    return {
      error: `reuses more than one session (${sessions.join(', ')}). Keep one ${sessionTagPrefix} tag`,
    }
  }
  const setup = setups[0]
  if (setup !== undefined) return { role: 'setup', name: setup }
  return { role: 'dependent', name: sessions[0] ?? '' }
}

export function isScenarioSession(
  value: ScenarioSessionTags,
): value is ScenarioSession {
  return value !== undefined && 'role' in value
}
