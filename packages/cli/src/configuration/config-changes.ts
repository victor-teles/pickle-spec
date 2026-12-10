import { z } from 'zod'

/** A configuration value as plain data: what a config file's default export evaluates to. */
export type ConfigValue =
  | string
  | number
  | boolean
  | null
  | readonly ConfigValue[]
  | { readonly [key: string]: ConfigValue }

export type ConfigEdit =
  | { kind: 'set'; path: readonly string[]; value: ConfigValue }
  | { kind: 'remove'; path: readonly string[] }

const configObjectSchema = z.record(z.string(), z.json())

function isPlainObject(
  value: ConfigValue | undefined,
): value is { readonly [key: string]: ConfigValue } {
  return configObjectSchema.safeParse(value).success
}

/**
 * Lists the smallest edits that turn `current` into `next`. Objects are
 * compared key by key so unchanged siblings, and their comments, stay as written.
 */
export function configChanges(
  current: ConfigValue | undefined,
  next: ConfigValue | undefined,
  path: readonly string[] = [],
): ConfigEdit[] {
  if (JSON.stringify(current) === JSON.stringify(next)) return []
  if (next === undefined) return [{ kind: 'remove', path }]
  const bothObjects = isPlainObject(current) && isPlainObject(next)
  if (path.length > 0 && !bothObjects) {
    return [{ kind: 'set', path, value: next }]
  }
  const currentObject = isPlainObject(current) ? current : {}
  const nextObject = isPlainObject(next) ? next : {}
  const removed = Object.keys(currentObject)
    .filter((key) => !Object.hasOwn(nextObject, key))
    .map((key): ConfigEdit => ({ kind: 'remove', path: [...path, key] }))
  const changed = Object.keys(nextObject).flatMap((key) =>
    configChanges(currentObject[key], nextObject[key], [...path, key]),
  )
  return [...removed, ...changed]
}
