import type { ScenarioStep } from '@pickle-spec/spec'
import { z } from 'zod'
import {
  type ScenarioFailureKind,
  scenarioFailureKinds,
} from '../execution/contracts/test-result-types'
import type { ExecutionPlanStepDisplay } from '../execution-plans/execution-plan-display'

type JsonCachePayload = z.core.util.JSONType

export interface ExecutionCacheKeyInput {
  projectKey: string
  scenarioId: string
  scenarioRevision: string
  executionTargetProfileId: string
  targetConfigurationFingerprint: string
  applicationRevision?: string
  adapterKind: string
  adapterCacheSchemaVersion: string
}

export interface ExecutionCacheKey extends ExecutionCacheKeyInput {
  applicationRevision: string
}

/**
 * Version 2 (plan 012) re-keyed the cache on project identity and made the
 * application revision optional; every version 1 entry is invalidated once.
 */
export const executionCacheEnvelopeSchemaVersion = 2

/**
 * The application revision of a key when the project does not opt in to
 * revision invalidation: the entry replays on any application revision.
 */
export const anyApplicationRevision = 'any'

export interface ExecutionCacheEnvelope<AdapterPayload = JsonCachePayload> {
  schemaVersion: typeof executionCacheEnvelopeSchemaVersion
  key: ExecutionCacheKey
  requiredVariables: string[]
  adapterPayload: AdapterPayload
}

export type ExecutionCachePrefixPolicy =
  | { readonly mixedReplay: true; readonly write: 'prefix' }
  | { readonly mixedReplay: false; readonly write: 'complete-scenario-only' }

export interface ExecutionCachePayloadValidator<
  AdapterPayload = JsonCachePayload,
> {
  adapterKind: string
  adapterCacheSchemaVersion: string
  parse(
    payload: z.core.util.JSONType,
    requiredVariables: readonly string[],
  ): AdapterPayload | undefined
  prefixStepCount(payload: AdapterPayload): number
}

export interface ExecutionCacheAdapter<
  AdapterPayload = JsonCachePayload,
> extends ExecutionCachePayloadValidator<AdapterPayload> {
  targetConfigurationFingerprint: string
  prefixPolicy?: ExecutionCachePrefixPolicy
  /**
   * Readable, value-free operations per cached step. The runner uses it to
   * show a repair as a diff between the cached and the repaired payload.
   * Must never return a secret value or a bound runtime value.
   */
  describeSteps?(
    payload: AdapterPayload,
    steps: readonly ScenarioStep[],
  ): readonly ExecutionPlanStepDisplay[]
}

/**
 * Why Replay stopped, or was not used, for a Scenario attempt. A closed set:
 * adding a value is a contract change for every reader of run evidence.
 */
export const replayStopReasons = [
  'target-not-found',
  'ambiguous-target',
  'action-failed',
  'end-state-mismatch',
  'viewport-changed',
  'missing-entry',
  'invalid-entry',
  'gap',
  'retry',
] as const

export type ReplayStopReason = (typeof replayStopReasons)[number]

/** How Adaptive mode took over after Replay stopped. */
export const replayHandoffs = ['resumed', 'restarted', 'none'] as const

export type ReplayHandoff = (typeof replayHandoffs)[number]

/**
 * What a Scenario's run did to its Execution cache entry. `would-update`: a
 * read-only run produced a cacheable entry that it did not write.
 */
export const cacheWriteOutcomes = [
  'saved',
  'kept',
  'unconfirmed',
  'evicted',
  'unchanged',
  'not-written',
  'would-update',
] as const

export type CacheWriteOutcome = (typeof cacheWriteOutcomes)[number]

export function prefixPolicyOf(
  adapter: ExecutionCacheAdapter,
): ExecutionCachePrefixPolicy {
  return adapter.prefixPolicy ?? { mixedReplay: true, write: 'prefix' }
}

const serializedExecutionCacheEnvelope = Symbol(
  'serializedExecutionCacheEnvelope',
)
const serializedExecutionCacheTerminalOutcome = Symbol(
  'serializedExecutionCacheTerminalOutcome',
)

export type SerializedExecutionCacheEnvelope = {
  readonly key: ExecutionCacheKey
  readonly source: string
  readonly [serializedExecutionCacheEnvelope]: true
}

export type TerminalCacheOutcome = Exclude<CacheOutcome, 'hit' | 'partial-hit'>

export function isTerminalCacheOutcome(
  outcome: CacheOutcome,
): outcome is TerminalCacheOutcome {
  return outcome !== 'hit' && outcome !== 'partial-hit'
}

export type ExecutionCacheTerminalOutcome = {
  state: 'passed' | 'failed' | 'skipped' | 'infrastructure-error'
  cacheOutcome: TerminalCacheOutcome
  cacheUncacheableReason?: ExecutionCacheUncacheableReason
  failureKind?: ScenarioFailureKind
}

export type SerializedExecutionCacheTerminalOutcome = {
  readonly source: string
  readonly [serializedExecutionCacheTerminalOutcome]: true
}

export interface ExecutionCacheLease {
  key: ExecutionCacheKey
  ownerToken: string
  baselineRevision?: number
  heartbeatMs: number
}

export interface ExecutionCacheEntrySnapshot {
  source: string
  revision: number
}

export type ExecutionCacheLeaseAcquisition =
  | { acquired: true; lease: ExecutionCacheLease }
  | {
      acquired: false
      ownerToken: string
      baselineRevision?: number
    }

export type ExecutionCacheLeaseWaitResult =
  | {
      status: 'released'
      published: boolean
      terminalOutcome?: SerializedExecutionCacheTerminalOutcome
    }
  | { status: 'timed-out' | 'cancelled' }

export interface ExecutionCacheLeasePublicationResult extends ExecutionCacheWriteResult {
  published: boolean
}

export interface ExecutionCacheCoordination {
  readCurrent(
    key: ExecutionCacheKey,
  ): Promise<ExecutionCacheEntrySnapshot | undefined>
  acquire(key: ExecutionCacheKey): Promise<ExecutionCacheLeaseAcquisition>
  renew(lease: ExecutionCacheLease): Promise<boolean>
  wait(
    key: ExecutionCacheKey,
    ownerToken: string,
    baselineRevision: number | undefined,
    signal?: AbortSignal,
  ): Promise<ExecutionCacheLeaseWaitResult>
  publish(
    lease: ExecutionCacheLease,
    serializedEnvelope: SerializedExecutionCacheEnvelope,
    metadata: ExecutionCacheWriteMetadata,
  ): Promise<ExecutionCacheLeasePublicationResult>
  complete(
    lease: ExecutionCacheLease,
    terminalOutcome: SerializedExecutionCacheTerminalOutcome,
  ): Promise<boolean>
  release(lease: ExecutionCacheLease): Promise<void>
}

export interface ExecutionCacheStore {
  /**
   * A read-only store never writes, publishes, or deletes. The runner checks
   * it and reports a cacheable result as `would-update` instead of writing.
   */
  readOnly?: boolean
  read(key: ExecutionCacheKey): Promise<string | undefined>
  write(
    serializedEnvelope: SerializedExecutionCacheEnvelope,
    metadata: ExecutionCacheWriteMetadata,
  ): Promise<ExecutionCacheWriteResult>
  delete(key: ExecutionCacheKey): Promise<void>
  inspect(): Promise<ExecutionCacheEntryMetadata[]>
  clear(): Promise<void>
  coordination?: ExecutionCacheCoordination
}

const terminalCacheOutcomeValues = [
  'miss',
  'refresh',
  'fallback',
  'uncacheable',
] as const

const cacheOutcomeValues = [
  'hit',
  'partial-hit',
  ...terminalCacheOutcomeValues,
] as const

export type CacheOutcome = (typeof cacheOutcomeValues)[number]

const executionCacheUncacheableReasonValues = [
  'application-revision-missing',
  'bound-parameter-value',
  'non-deterministic-action',
  'non-deterministic-assertion',
  'payload-validation-failed',
  'entry-too-large',
] as const

export type ExecutionCacheUncacheableReason =
  (typeof executionCacheUncacheableReasonValues)[number]

export interface ExecutionCacheWriteMetadata {
  sourceRunId: string
  evaluationModel?: string
  evaluationInferenceCount: number
}

export interface ExecutionCacheEntryMetadata extends ExecutionCacheWriteMetadata {
  key: ExecutionCacheKey
  createdAt: string
  lastUsedAt: string
  hitCount: number
  payloadDigest: string
  sizeBytes: number
}

export interface ExecutionCacheWriteResult {
  stored: boolean
  evictedEntries: number
}

export interface DeserializeExecutionCacheEnvelopeInput<AdapterPayload> {
  source: string
  expectedKey: ExecutionCacheKey
  payloadValidator: ExecutionCachePayloadValidator<AdapterPayload>
}

const nonemptyString = z.string().refine((value) => value.trim().length > 0)
const variableName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/)

const executionCacheKeyInputSchema = z.strictObject({
  projectKey: nonemptyString,
  scenarioId: nonemptyString,
  scenarioRevision: nonemptyString,
  executionTargetProfileId: nonemptyString,
  targetConfigurationFingerprint: nonemptyString,
  applicationRevision: z.string().optional(),
  adapterKind: nonemptyString,
  adapterCacheSchemaVersion: nonemptyString,
})

export const executionCacheKeySchema = executionCacheKeyInputSchema.extend({
  applicationRevision: nonemptyString,
})

const executionCacheEnvelopeSchema = z.strictObject({
  schemaVersion: z.literal(executionCacheEnvelopeSchemaVersion),
  key: executionCacheKeySchema,
  requiredVariables: z.array(variableName),
  adapterPayload: z.json(),
})

const executionCacheTerminalOutcomeSchema = z.strictObject({
  state: z.enum(['passed', 'failed', 'skipped', 'infrastructure-error']),
  cacheOutcome: z.enum(terminalCacheOutcomeValues),
  cacheUncacheableReason: z
    .enum(executionCacheUncacheableReasonValues)
    .optional(),
  failureKind: z.enum(scenarioFailureKinds).optional(),
})

export function serializeExecutionCacheTerminalOutcome(
  outcome: ExecutionCacheTerminalOutcome,
): SerializedExecutionCacheTerminalOutcome {
  const parsed = executionCacheTerminalOutcomeSchema.parse(outcome)
  return Object.freeze({
    source: JSON.stringify(parsed),
    [serializedExecutionCacheTerminalOutcome]: true as const,
  })
}

export function deserializeExecutionCacheTerminalOutcome(
  serialized: Pick<SerializedExecutionCacheTerminalOutcome, 'source'>,
): ExecutionCacheTerminalOutcome | undefined {
  try {
    return executionCacheTerminalOutcomeSchema.safeParse(
      JSON.parse(serialized.source),
    ).data
  } catch {
    return undefined
  }
}

function invalidKeyMessage(error: z.ZodError): string {
  const unsupported = error.issues.find(
    (issue) => issue.code === 'unrecognized_keys',
  )
  if (unsupported?.code === 'unrecognized_keys') {
    return unsupported.keys
      .map((key) => `${key} is not supported in an Execution cache key`)
      .join('\n')
  }
  return 'Execution cache key fields must be non-empty strings'
}

/** The key's application revision: the configured one, or `any`. */
export function executionCacheApplicationRevision(
  applicationRevision: string | undefined,
): string {
  return applicationRevision?.trim()
    ? applicationRevision
    : anyApplicationRevision
}

export function resolveExecutionCacheKey(
  input: ExecutionCacheKeyInput,
): ExecutionCacheKey {
  const parsed = executionCacheKeyInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidKeyMessage(parsed.error))
  return {
    ...parsed.data,
    applicationRevision: executionCacheApplicationRevision(
      parsed.data.applicationRevision,
    ),
  }
}

function keysEqual(left: ExecutionCacheKey, right: ExecutionCacheKey): boolean {
  return (
    left.projectKey === right.projectKey &&
    left.scenarioId === right.scenarioId &&
    left.scenarioRevision === right.scenarioRevision &&
    left.executionTargetProfileId === right.executionTargetProfileId &&
    left.targetConfigurationFingerprint ===
      right.targetConfigurationFingerprint &&
    left.applicationRevision === right.applicationRevision &&
    left.adapterKind === right.adapterKind &&
    left.adapterCacheSchemaVersion === right.adapterCacheSchemaVersion
  )
}

function hasUniqueVariables(requiredVariables: readonly string[]): boolean {
  return new Set(requiredVariables).size === requiredVariables.length
}

function parseAdapterPayload<AdapterPayload>(
  envelope: ExecutionCacheEnvelope,
  validator: ExecutionCachePayloadValidator<AdapterPayload>,
): AdapterPayload | undefined {
  if (
    envelope.key.adapterKind !== validator.adapterKind ||
    envelope.key.adapterCacheSchemaVersion !==
      validator.adapterCacheSchemaVersion
  ) {
    return undefined
  }
  try {
    return validator.parse(envelope.adapterPayload, envelope.requiredVariables)
  } catch {
    return undefined
  }
}

function validatedEnvelope<AdapterPayload>(
  envelope: ExecutionCacheEnvelope,
  validator: ExecutionCachePayloadValidator<AdapterPayload>,
): ExecutionCacheEnvelope<AdapterPayload> | undefined {
  const adapterPayload = parseAdapterPayload(envelope, validator)
  if (adapterPayload === undefined) return undefined
  return { ...envelope, adapterPayload }
}

export function serializeExecutionCacheEnvelope<AdapterPayload>(
  envelope: ExecutionCacheEnvelope,
  payloadValidator: ExecutionCachePayloadValidator<AdapterPayload>,
): SerializedExecutionCacheEnvelope {
  const parsed = executionCacheEnvelopeSchema.safeParse(envelope).data
  if (!parsed || !hasUniqueVariables(parsed.requiredVariables)) {
    throw new Error('Execution cache envelope is not cacheable')
  }
  const validated = validatedEnvelope(parsed, payloadValidator)
  if (!validated) {
    throw new Error('Execution cache adapter payload is not cacheable')
  }
  return Object.freeze({
    key: Object.freeze({ ...validated.key }),
    source: JSON.stringify(validated),
    [serializedExecutionCacheEnvelope]: true as const,
  })
}

/**
 * Re-serializes an entry read from another store, such as a shared cache
 * directory. It checks the envelope shape and key but not the adapter payload:
 * the runner validates the payload on every read and deletes an entry that
 * fails, exactly as for an entry it wrote itself.
 */
export function serializeStoredExecutionCacheEnvelope(
  source: string,
  expectedKey: ExecutionCacheKey,
): SerializedExecutionCacheEnvelope | undefined {
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    return undefined
  }
  const parsed = executionCacheEnvelopeSchema.safeParse(value).data
  if (
    !parsed ||
    !hasUniqueVariables(parsed.requiredVariables) ||
    !keysEqual(parsed.key, expectedKey)
  ) {
    return undefined
  }
  return Object.freeze({
    key: Object.freeze({ ...parsed.key }),
    source: JSON.stringify(parsed),
    [serializedExecutionCacheEnvelope]: true as const,
  })
}

export function deserializeExecutionCacheEnvelope<AdapterPayload>(
  input: DeserializeExecutionCacheEnvelopeInput<AdapterPayload>,
): ExecutionCacheEnvelope<AdapterPayload> | undefined {
  let value: unknown
  try {
    value = JSON.parse(input.source)
  } catch {
    return undefined
  }
  const parsed = executionCacheEnvelopeSchema.safeParse(value).data
  if (!parsed || !hasUniqueVariables(parsed.requiredVariables)) return undefined
  const envelope = validatedEnvelope(parsed, input.payloadValidator)
  if (!envelope || !keysEqual(envelope.key, input.expectedKey)) return undefined
  return envelope
}
