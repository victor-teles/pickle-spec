import type { ScenarioStep } from '../parsing/specification'

export const visualScopes = ['viewport', 'full-page', 'element'] as const
export type VisualScope = (typeof visualScopes)[number]

/** A deterministic visual comparison step. It never reaches the model. */
export interface VisualStep {
  name: string
  scope: VisualScope
  /** CSS selector of the compared element when `scope` is `element`. */
  element?: string
  /** CSS selectors painted over before capture and comparison. */
  mask: string[]
  /** Per-pixel color tolerance from 0 (exact) to 1. */
  threshold: number
  /** Number of differing pixels still accepted. */
  maxDiffPixels: number
}

export type VisualStepParse =
  | { kind: 'visual'; visual: VisualStep }
  | { kind: 'invalid'; message: string }

export const defaultVisualThreshold = 0.2
export const defaultVisualMaxDiffPixels = 0
export const visualOptionNames = [
  'mask',
  'threshold',
  'max diff pixels',
] as const

const pagePattern =
  /^(?:the\s+)?(full\s+)?page\s+matches\s+the\s+"([^"]*)"\s+screenshot\.?$/i
const elementPattern =
  /^(?:the\s+)?"([^"]*)"\s+element\s+matches\s+the\s+"([^"]*)"\s+screenshot\.?$/i
const namePattern = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/
const placeholderPattern = /<[^>]*>/

type VisualTarget = Pick<VisualStep, 'name' | 'scope' | 'element'>

function visualTarget(text: string): VisualTarget | undefined {
  const trimmed = text.trim()
  const page = trimmed.match(pagePattern)
  if (page) {
    return {
      name: page[2] ?? '',
      scope: page[1] ? 'full-page' : 'viewport',
    }
  }
  const element = trimmed.match(elementPattern)
  if (!element) return undefined
  return {
    name: element[2] ?? '',
    scope: 'element',
    element: (element[1] ?? '').trim(),
  }
}

function invalid(message: string): VisualStepParse {
  return { kind: 'invalid', message }
}

function optionKey(cell: string): string {
  return cell
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, ' ')
}

type VisualOptions = Pick<VisualStep, 'mask' | 'threshold' | 'maxDiffPixels'>

function applyOption(
  options: VisualOptions,
  key: string,
  value: string,
): string | undefined {
  if (key === 'mask') {
    if (!value) return 'A mask option needs a CSS selector'
    if (placeholderPattern.test(value)) {
      return 'A mask selector cannot use Examples variables or secret handles'
    }
    options.mask.push(value)
    return undefined
  }
  if (key === 'threshold') {
    const threshold = Number(value)
    if (value === '' || !Number.isFinite(threshold)) {
      return `threshold must be a number from 0 to 1, received ${JSON.stringify(value)}`
    }
    if (threshold < 0 || threshold > 1) {
      return `threshold must be from 0 to 1, received ${value}`
    }
    options.threshold = threshold
    return undefined
  }
  if (key === 'max diff pixels') {
    const pixels = Number(value)
    if (value === '' || !Number.isSafeInteger(pixels) || pixels < 0) {
      return `max diff pixels must be a non-negative integer, received ${JSON.stringify(value)}`
    }
    options.maxDiffPixels = pixels
    return undefined
  }
  return `Unknown visual comparison option ${JSON.stringify(key)}. Use ${visualOptionNames.join(', ')}.`
}

function isHeaderRow(row: readonly string[]): boolean {
  return (
    row.length === 2 &&
    optionKey(row[0] ?? '') === 'option' &&
    optionKey(row[1] ?? '') === 'value'
  )
}

function visualOptions(
  step: ScenarioStep,
): VisualOptions | { message: string } {
  const options: VisualOptions = {
    mask: [],
    threshold: defaultVisualThreshold,
    maxDiffPixels: defaultVisualMaxDiffPixels,
  }
  if (step.argument?.docString !== undefined) {
    return {
      message: 'Visual comparison options use a data table, not a doc string',
    }
  }
  const rows = step.argument?.dataTable ?? []
  for (const [index, row] of rows.entries()) {
    if (index === 0 && isHeaderRow(row)) continue
    if (row.length !== 2) {
      return {
        message:
          'Each visual comparison option row needs two cells: | option | value |',
      }
    }
    const failure = applyOption(
      options,
      optionKey(row[0] ?? ''),
      (row[1] ?? '').trim(),
    )
    if (failure) return { message: failure }
  }
  return options
}

function targetProblem(
  step: ScenarioStep,
  target: VisualTarget,
): string | undefined {
  if (step.type !== 'outcome') {
    return 'Visual comparison steps must be outcome (Then) steps'
  }
  if (placeholderPattern.test(target.name)) {
    return 'A screenshot name cannot use Examples variables or secret handles'
  }
  if (!namePattern.test(target.name)) {
    return (
      `Screenshot name ${JSON.stringify(target.name)} must start with a letter or digit and use ` +
      'only letters, digits, spaces, ".", "_", or "-" (at most 80 characters)'
    )
  }
  if (target.scope !== 'element') return undefined
  if (!target.element) return 'The element form needs a CSS selector'
  if (placeholderPattern.test(target.element)) {
    return 'An element selector cannot use Examples variables or secret handles'
  }
  return undefined
}

/**
 * Recognizes a visual comparison step without a model:
 * `the page matches the "checkout" screenshot`,
 * `the full page matches the "checkout" screenshot`, or
 * `the "<css selector>" element matches the "cart" screenshot`.
 * Returns undefined when the step is not a visual step.
 */
export function visualStepOf(step: ScenarioStep): VisualStepParse | undefined {
  const target = visualTarget(step.text)
  if (!target) return undefined
  const problem = targetProblem(step, target)
  if (problem) return invalid(problem)
  const options = visualOptions(step)
  if ('message' in options) return invalid(options.message)
  return { kind: 'visual', visual: { ...target, ...options } }
}

export function isVisualStep(step: ScenarioStep): boolean {
  return visualTarget(step.text) !== undefined
}

/** Lowercases and keeps only characters that are safe in a file name. */
export function visualFileSegment(value: string): string {
  const segment = value
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/g, '-')
    .replaceAll(/\.{2,}/g, '.')
    .replaceAll(/^-+|-+$/g, '')
  return segment === '' || segment === '.' || segment === '..'
    ? 'default'
    : segment
}

/**
 * Project-relative baseline path beside the Specification:
 * `features/checkout.feature-snapshots/checkout-desktop.png`.
 */
export function visualBaselinePath(
  specificationUri: string,
  name: string,
  profileId: string,
): string {
  const uri = specificationUri.replaceAll('\\', '/')
  const slash = uri.lastIndexOf('/')
  const directory = slash >= 0 ? uri.slice(0, slash + 1) : ''
  const file = uri.slice(slash + 1)
  return `${directory}${file}-snapshots/${visualFileSegment(name)}-${visualFileSegment(profileId)}.png`
}
