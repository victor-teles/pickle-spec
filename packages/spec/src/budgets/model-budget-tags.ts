import type { Scenario, Specification } from '../parsing/specification'

/**
 * Limits on model use for one Scenario attempt. Each limit is optional; an
 * absent limit is unbounded.
 */
export interface ModelBudget {
  maxModelCalls?: number
  maxAgentSteps?: number
  maxTokens?: number
}

export type ModelBudgetLimit = keyof ModelBudget

/** Scenario tags that set one budget limit, as `<prefix><positive integer>`. */
export const modelBudgetTagPrefixes = {
  maxModelCalls: '@pickle:max-model-calls:',
  maxAgentSteps: '@pickle:max-agent-steps:',
  maxTokens: '@pickle:max-tokens:',
} as const satisfies Record<ModelBudgetLimit, string>

export const modelBudgetLimits = [
  'maxModelCalls',
  'maxAgentSteps',
  'maxTokens',
] as const satisfies readonly ModelBudgetLimit[]

const positiveInteger = /^[1-9]\d*$/

export function isModelBudgetTag(tag: string): boolean {
  return modelBudgetLimits.some((limit) =>
    tag.startsWith(modelBudgetTagPrefixes[limit]),
  )
}

/**
 * Reads the budget limits a Scenario sets with tags. Feature tags are
 * inherited, so a limit on the Feature applies to each of its Scenarios.
 */
export function modelBudgetOf(
  tags: readonly string[],
): { budget: ModelBudget } | { error: string } {
  const budget: ModelBudget = {}
  for (const limit of modelBudgetLimits) {
    const prefix = modelBudgetTagPrefixes[limit]
    const values = [
      ...new Set(
        tags
          .filter((tag) => tag.startsWith(prefix))
          .map((tag) => tag.slice(prefix.length)),
      ),
    ]
    if (values.length === 0) continue
    if (values.length > 1) {
      return {
        error: `sets ${prefix} more than once (${values.join(', ')}). Keep one value`,
      }
    }
    const value = values[0] ?? ''
    if (!positiveInteger.test(value) || !Number.isSafeInteger(Number(value))) {
      return {
        error: `has an invalid budget tag ${prefix}${value}. Use a positive whole number`,
      }
    }
    budget[limit] = Number(value)
  }
  return { budget }
}

function scenarioLabel(scenario: Scenario): string {
  return `Scenario "${scenario.template?.name ?? scenario.name}"`
}

/** Lists malformed budget tags across Specifications, one message each. */
export function modelBudgetTagErrors(
  specifications: readonly Specification[],
): string[] {
  const errors = specifications.flatMap((specification) =>
    specification.scenarios.flatMap((scenario) => {
      const parsed = modelBudgetOf(scenario.tags)
      return 'error' in parsed
        ? [
            `Invalid Specification ${specification.source.uri}: ${scenarioLabel(scenario)} ${parsed.error}, and run pickle check again.`,
          ]
        : []
    }),
  )
  return [...new Set(errors)]
}
