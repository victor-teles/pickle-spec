import type { ScenarioStep } from '../parsing/specification'

/** Detects every `<secret:…>` token; the name grammar is checked separately. */
export const secretHandlePattern = /<secret:([^>]*)>/g
export const secretNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/
export const secretBindingPrefix = 'secret:'

export function secretHandle(name: string): string {
  return `<${secretBindingPrefix}${name}>`
}

export function isSecretName(name: string): boolean {
  return secretNamePattern.test(name)
}

/** Returns every handle name in a value, including malformed names. */
export function secretHandleNames(value: string): string[] {
  return [...value.matchAll(secretHandlePattern)].map((match) => match[1] ?? '')
}

export function containsSecretHandle(value: string): boolean {
  return value.includes(`<${secretBindingPrefix}`)
}

function stepValues(step: ScenarioStep): string[] {
  return [
    step.text,
    ...(step.argument?.dataTable ?? []).flat(),
    ...(step.argument?.docString === undefined
      ? []
      : [step.argument.docString]),
  ]
}

/** Lists every handle name in a step's text, data table, and doc string. */
export function stepSecretHandleNames(step: ScenarioStep): string[] {
  return [...new Set(stepValues(step).flatMap(secretHandleNames))]
}

/** Lists the well-formed secret names referenced by compiled steps. */
export function stepsSecretNames(steps: readonly ScenarioStep[]): string[] {
  return [...new Set(steps.flatMap(stepSecretHandleNames).filter(isSecretName))]
}

export interface SourceSecretPlacement {
  label: string
  line: number
}

/** The parsed Specification that owns recorded source placements. */
export interface SecretPlacementOwner {
  readonly source: { readonly uri: string }
}

const sourcePlacements = new WeakMap<
  SecretPlacementOwner,
  SourceSecretPlacement[]
>()

/** Records handles found in names and Examples tables while parsing. */
export function recordSourceSecretPlacements(
  specification: SecretPlacementOwner,
  placements: readonly SourceSecretPlacement[],
): void {
  if (placements.length > 0)
    sourcePlacements.set(specification, [...placements])
}

export function sourceSecretPlacements(
  specification: SecretPlacementOwner,
): readonly SourceSecretPlacement[] {
  return sourcePlacements.get(specification) ?? []
}
