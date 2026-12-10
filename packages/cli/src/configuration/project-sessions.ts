import {
  modelBudgetTagErrors,
  type Specification,
  sessionWarnings,
  setupSessionNames,
  validateSessionsAndSecrets,
} from '@pickle-spec/spec'
import type { PickleConfig } from './config'

/**
 * Lists session, secret handle, and budget tag errors for the project: the
 * Specification rules plus `sessions` configuration entries that name no
 * setup Scenario.
 */
export function projectSessionErrors(
  specifications: readonly Specification[],
  config: Pick<PickleConfig, 'secrets' | 'sessions'>,
): string[] {
  const errors = [
    ...validateSessionsAndSecrets(specifications, {
      declaredSecrets: Object.keys(config.secrets ?? {}),
    }),
    ...modelBudgetTagErrors(specifications),
  ]
  const setups = new Set(setupSessionNames(specifications))
  for (const name of Object.keys(config.sessions ?? {})) {
    if (setups.has(name)) continue
    errors.push(
      `Configuration sessions.${name} has no setup Scenario. ` +
        `Tag one Scenario @pickle:setup:${name} or remove sessions.${name}, and run pickle check again.`,
    )
  }
  return errors
}

/**
 * Throws every session and secret handle error at once and returns the
 * warnings, such as an ignored setup Scenario whose dependents still run.
 */
export function validateProjectSessions(
  specifications: readonly Specification[],
  config: Pick<PickleConfig, 'secrets' | 'sessions'>,
): string[] {
  const errors = projectSessionErrors(specifications, config)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  return sessionWarnings(specifications)
}
