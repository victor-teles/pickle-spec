import { InvalidArgumentError } from 'commander'
import { validateChangedSinceRef } from './changed-paths'

export function integer(flag: string, minimum: number) {
  return (value: string): number => {
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < minimum) {
      throw new InvalidArgumentError(
        `${flag} requires an integer greater than or equal to ${minimum}`,
      )
    }
    return parsed
  }
}

export function oneOf<const Value extends string>(
  flag: string,
  values: readonly Value[],
) {
  return (value: string): Value => {
    const parsed = values.find((candidate) => candidate === value)
    if (!parsed) {
      throw new InvalidArgumentError(`${flag} requires ${values.join(', ')}`)
    }
    return parsed
  }
}

export function absoluteUrl(flag: string) {
  return (value: string): string => {
    if (!URL.canParse(value)) {
      throw new InvalidArgumentError(
        `${flag} requires a full URL, such as http://localhost:3000`,
      )
    }
    return value
  }
}

export function collect<Value>(value: Value, previous?: Value[]): Value[] {
  return [...(previous ?? []), value]
}

/** Parses a `--changed-since` git ref; git resolves it later. */
export function changedSinceRef(value: string): string {
  try {
    return validateChangedSinceRef(value)
  } catch (error) {
    throw new InvalidArgumentError(
      error instanceof Error ? error.message : String(error),
    )
  }
}
