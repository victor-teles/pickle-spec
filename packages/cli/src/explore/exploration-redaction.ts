import {
  type ExplorationRecord,
  explorationRecordSchema,
  type RunEvent,
  type RunEventPayload,
  runEventSchema,
  type SessionStateValue,
  testRunSchemaVersion,
} from '@pickle-spec/runner'
import { z } from 'zod'

// Short values would redact ordinary words; credentials and tokens are longer.
const minimumRedactedLength = 6
const redactedValue = '<redacted>'

interface Replacement {
  escaped: string
  replacement: string
}

/** Text that must never appear in exploration events or findings. */
export interface ExplorationSensitiveValues {
  /** Resolved `<secret:NAME>` values, replaced with their handle. */
  secrets?: ReadonlyMap<string, string>
  /** Other known credential values, replaced with `<redacted>`. */
  credentials?: readonly string[]
}

export interface ExplorationRedactor {
  event(event: RunEvent): RunEvent
  /** Redacts a payload and stamps it as an event ready to append. */
  payload(payload: RunEventPayload): RunEvent
  record(record: ExplorationRecord): ExplorationRecord
  text(value: string): string
  /** Adds values captured during the run, such as restored session state. */
  add(values: readonly string[]): void
  /** Adds a resolved secret handle value, replaced with `<secret:NAME>`. */
  addSecret(name: string, value: string): void
}

const sessionStateSchema = z.object({
  cookies: z.array(z.object({ value: z.string() })).optional(),
  origins: z
    .array(
      z.object({
        localStorage: z.array(z.object({ value: z.string() })),
      }),
    )
    .optional(),
})

/** Cookie and localStorage values of a captured web session state. */
export function sessionStateValues(state: SessionStateValue): string[] {
  const parsed = sessionStateSchema.safeParse(state)
  if (!parsed.success) return []
  return [
    ...(parsed.data.cookies ?? []).map((cookie) => cookie.value),
    ...(parsed.data.origins ?? []).flatMap((origin) =>
      origin.localStorage.map((item) => item.value),
    ),
  ]
}

function escapedJson(value: string): string {
  return JSON.stringify(value).slice(1, -1)
}

/**
 * Builds the guard applied before anything from an exploration is persisted.
 * Values are replaced in the JSON text, longest first, so a value inside any
 * field (including model-written findings) is removed.
 */
export function createExplorationRedactor(
  values: ExplorationSensitiveValues,
): ExplorationRedactor {
  const replacements: Replacement[] = []
  const known = new Set<string>()
  const push = (value: string, replacement: string) => {
    if (value.length < minimumRedactedLength || known.has(value)) return
    known.add(value)
    replacements.push({ escaped: escapedJson(value), replacement })
    replacements.sort(
      (left, right) => right.escaped.length - left.escaped.length,
    )
  }
  for (const [name, value] of values.secrets ?? []) {
    push(value, `<secret:${name}>`)
  }
  for (const value of values.credentials ?? [])
    push(value.trim(), redactedValue)

  const json = (serialized: string): string =>
    replacements.reduce(
      (text, { escaped, replacement }) =>
        text.includes(escaped) ? text.replaceAll(escaped, replacement) : text,
      serialized,
    )

  const event = (value: RunEvent): RunEvent => {
    const serialized = JSON.stringify(value)
    const redacted = json(serialized)
    return redacted === serialized
      ? value
      : runEventSchema.parse(JSON.parse(redacted))
  }

  return {
    event,
    payload(payload) {
      // The store assigns the sequence; the envelope only lets the schema
      // validate the redacted payload.
      return event({
        ...payload,
        schemaVersion: testRunSchemaVersion,
        sequence: 1,
        occurredAt: new Date().toISOString(),
      })
    },
    record(record) {
      return explorationRecordSchema.parse(
        JSON.parse(json(JSON.stringify(record))),
      )
    },
    text(value) {
      return z.string().parse(JSON.parse(json(JSON.stringify(value))))
    },
    add(added) {
      for (const value of added) push(value, redactedValue)
    },
    addSecret(name, value) {
      push(value, `<secret:${name}>`)
    },
  }
}
