export const configConflictMessage =
  'pickle.config.jsonc changed on disk after Studio loaded it. Studio reloaded the current settings; review them and save again.'

/** Raised when a Studio config edit is based on an outdated file revision. */
export class StudioConfigConflictError extends Error {
  readonly code = 'config-conflict'

  constructor() {
    super(configConflictMessage)
    this.name = 'StudioConfigConflictError'
  }
}
