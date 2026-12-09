import type {
  CacheRepair,
  RunScenarioInput,
} from '../../execution/run-scenario-types'
import type {
  ExecutionPlanOperationDisplay,
  ExecutionPlanStepDisplay,
  ExecutionPlanTemplateDisplay,
} from '../../execution-plans/execution-plan-display'
import { requiredValue } from '../../required-value'
import type { CachedStepPrefixSource } from '../cached-step-prefix'
import { serializedContainsRuntimeValue } from './scenario-cache-run'

function templateText(template: ExecutionPlanTemplateDisplay): string {
  return template.segments
    .map((segment) => {
      if (segment.kind === 'literal') return segment.value
      if (segment.kind === 'variable') return `<${segment.name}>`
      return '<redacted>'
    })
    .join('')
}

/** One readable line per cached operation, for example `Click #submit`. */
export function operationText(
  operation: ExecutionPlanOperationDisplay,
): string {
  const parts = [operation.summary]
  if (operation.target) {
    const nth =
      operation.target.nth === undefined ? '' : ` [${operation.target.nth}]`
    parts.push(`${templateText(operation.target.selector)}${nth}`)
  }
  if (operation.check && operation.kind === 'wait-for') {
    parts.push(operation.check)
  }
  if (operation.value) parts.push(`"${templateText(operation.value)}"`)
  return parts.join(' ')
}

function describe(
  input: RunScenarioInput,
  source: CachedStepPrefixSource,
): readonly ExecutionPlanStepDisplay[] | undefined {
  const adapter = requiredValue(input.adapter.executionCache)
  if (!adapter.describeSteps) return undefined
  try {
    const payload = adapter.parse(
      source.adapterPayload,
      source.requiredVariables,
    )
    if (payload === undefined) return undefined
    const steps = input.scenario.template?.steps ?? input.scenario.steps
    return adapter.describeSteps(payload, steps)
  } catch {
    return undefined
  }
}

function stepOperations(
  steps: readonly ExecutionPlanStepDisplay[],
  index: number,
): string[] {
  return (
    steps.find((step) => step.index === index)?.operations.map(operationText) ??
    []
  )
}

/**
 * The readable difference between a cached entry and the repair Adaptive
 * mode produced. Undefined when the adapter cannot describe its payload or
 * the description would carry a bound runtime value.
 */
export function cacheRepairDiff(
  input: RunScenarioInput,
  cached: CachedStepPrefixSource,
  repaired: CachedStepPrefixSource,
): CacheRepair | undefined {
  const before = describe(input, cached)
  const after = describe(input, repaired)
  if (!before || !after) return undefined
  const indexes = [
    ...new Set([...before, ...after].map((step) => step.index)),
  ].toSorted((left, right) => left - right)
  const steps = indexes.flatMap((index) => {
    const cachedOperations = stepOperations(before, index)
    const repairedOperations = stepOperations(after, index)
    return JSON.stringify(cachedOperations) ===
      JSON.stringify(repairedOperations)
      ? []
      : [{ index, cached: cachedOperations, repaired: repairedOperations }]
  })
  const repair = { steps }
  return serializedContainsRuntimeValue(JSON.stringify(repair), input)
    ? undefined
    : repair
}
