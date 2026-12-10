export const authoringSetupRequiredCode = 'authoring-setup-required'

/**
 * Raised by an authoring gateway when Propose Specification cannot run until
 * the project is configured, for example when the model has no API key.
 * Studio shows the message with a way to open Settings.
 */
export class StudioAuthoringSetupError extends Error {
  readonly code = authoringSetupRequiredCode

  constructor(message: string) {
    super(message)
    this.name = 'StudioAuthoringSetupError'
  }
}

/** Matches setup errors by code so separately loaded copies still match. */
export function isAuthoringSetupError(
  error: unknown,
): error is StudioAuthoringSetupError {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === authoringSetupRequiredCode
  )
}
