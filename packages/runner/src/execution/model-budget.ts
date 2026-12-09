import {
  type ModelBudget,
  type ModelBudgetLimit,
  modelBudgetLimits,
  modelBudgetOf,
  modelBudgetTagPrefixes,
} from '@pickle-spec/spec'

export type { ModelBudget, ModelBudgetLimit } from '@pickle-spec/spec'

const limitNouns: Record<ModelBudgetLimit, string> = {
  maxModelCalls: 'model calls',
  maxAgentSteps: 'agent steps',
  maxTokens: 'tokens',
}

/**
 * Thrown by an adapter when a Scenario attempt would exceed its model budget.
 * The runner records the attempt as `failed` with `failureKind:
 * 'budget-exceeded'`, never as passed.
 */
export class ModelBudgetExceededError extends Error {
  override readonly name = 'ModelBudgetExceededError'

  constructor(
    readonly limit: ModelBudgetLimit,
    readonly max: number,
    readonly used: number,
    /** Where the limit was set, for example `web.budget.maxModelCalls`. */
    readonly source: string,
  ) {
    super(
      `Model budget exceeded: ${used} of ${max} ${limitNouns[limit]} used (${source}).`,
    )
  }
}

/** Finds a budget error in `cause` or its own `cause` chain. */
export function findModelBudgetExceeded(
  cause: unknown,
): ModelBudgetExceededError | undefined {
  const seen = new Set<unknown>()
  let current = cause
  while (current instanceof Error && !seen.has(current)) {
    if (current instanceof ModelBudgetExceededError) return current
    seen.add(current)
    current = current.cause
  }
  return undefined
}

/** A budget limit and where it was set. */
export interface ResolvedModelBudgetLimit {
  max: number
  source: string
}

export type ResolvedModelBudget = Partial<
  Record<ModelBudgetLimit, ResolvedModelBudgetLimit>
>

/**
 * Combines a profile budget with the Scenario's budget tags; a tag replaces
 * the profile value of its own limit only. `profileSource` names the profile
 * setting, for example `web.budget`.
 */
export function resolveModelBudget(
  profile: ModelBudget | undefined,
  tags: readonly string[],
  profileSource: string,
): ResolvedModelBudget {
  const tagged = modelBudgetOf(tags)
  if ('error' in tagged) throw new Error(`Scenario ${tagged.error}`)
  const resolved: ResolvedModelBudget = {}
  for (const limit of modelBudgetLimits) {
    const fromTag = tagged.budget[limit]
    const fromProfile = profile?.[limit]
    if (fromTag !== undefined) {
      resolved[limit] = {
        max: fromTag,
        source: `${modelBudgetTagPrefixes[limit]}${fromTag}`,
      }
    } else if (fromProfile !== undefined) {
      resolved[limit] = {
        max: fromProfile,
        source: `${profileSource}.${limit}`,
      }
    }
  }
  return resolved
}

export interface ModelBudgetMeter {
  /** Throws before a model call that the call or token limit forbids. */
  beforeModelCall(): void
  /** Throws before an agent-chosen browser action beyond the step limit. */
  beforeAgentStep(): void
  /** Throws once reported token use exceeds the token limit. */
  afterModelCall(): void
}

/**
 * Counts model use for one Scenario attempt. `readTokens` returns the input
 * plus output tokens the model reported so far in this attempt, when known.
 */
export function createModelBudgetMeter(
  budget: ResolvedModelBudget,
  readTokens: () => number | undefined,
): ModelBudgetMeter {
  let modelCalls = 0
  let agentSteps = 0

  function checkTokens(): void {
    const limit = budget.maxTokens
    const tokens = readTokens()
    if (!limit || tokens === undefined || tokens <= limit.max) return
    throw new ModelBudgetExceededError(
      'maxTokens',
      limit.max,
      tokens,
      limit.source,
    )
  }

  function take(name: 'maxModelCalls' | 'maxAgentSteps', used: number): number {
    const limit = budget[name]
    if (limit && used >= limit.max) {
      throw new ModelBudgetExceededError(name, limit.max, used, limit.source)
    }
    return used + 1
  }

  return {
    beforeModelCall() {
      checkTokens()
      modelCalls = take('maxModelCalls', modelCalls)
    },
    beforeAgentStep() {
      agentSteps = take('maxAgentSteps', agentSteps)
    },
    afterModelCall: checkTokens,
  }
}
