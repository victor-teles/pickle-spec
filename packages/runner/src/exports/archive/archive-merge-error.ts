export type RunArchiveMergeErrorCode =
  | 'no-archives'
  | 'duplicate-archive'
  | 'application-revision-mismatch'
  | 'suite-mismatch'
  | 'source-run-mismatch'
  | 'duplicate-result'
  | 'shard-total-mismatch'
  | 'duplicate-shard'
  | 'missing-shard'
  | 'unsharded-archive'

/** A merge that would not produce one consistent Test run. */
export class RunArchiveMergeError extends Error {
  readonly code: RunArchiveMergeErrorCode

  constructor(code: RunArchiveMergeErrorCode, message: string) {
    super(`${message} (${code})`)
    this.name = 'RunArchiveMergeError'
    this.code = code
  }
}
