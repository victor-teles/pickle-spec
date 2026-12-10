/** Raised when a visual baseline cannot be accepted from the requested step. */
export class StudioVisualBaselineRefusedError extends Error {
  readonly code = 'visual-baseline-refused'

  constructor(message: string) {
    super(message)
    this.name = 'StudioVisualBaselineRefusedError'
  }
}
