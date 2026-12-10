import { explorationSeverities } from '@pickle-spec/runner'
import { z } from 'zod'

/** What the explorer tells the model before each turn. Names and text only. */
export interface WebExplorationTurnRequest {
  /** The user's exploration goal, when one was given. */
  goal?: string
  /** Origin and path of the base URL; no credentials, query, or fragment. */
  baseUrl: string
  /** 1-based number of this turn. */
  turn: number
  maxTurns: number
  /** One line per earlier action, including blocked and failed ones. */
  history: readonly string[]
  /** Titles of findings already reported in this exploration. */
  reported: readonly string[]
  /**
   * Project file paths changed since a git ref (`--changed-since`): names
   * only, at most {@link explorationFocusPathLimit}, never file content. A
   * hint about where to look first, never a limit on where to explore.
   */
  focusPaths?: readonly string[]
}

/** The most changed file paths an exploration passes to the model. */
export const explorationFocusPathLimit = 50
const focusPathMaxLength = 300

/** Bounds focus paths to names the model may see: trimmed, short, and capped. */
export function explorationFocusPaths(
  paths: readonly string[] | undefined,
): string[] | undefined {
  if (!paths?.length) return undefined
  const bounded = paths
    .map((path) => path.trim())
    .filter((path) => path.length > 0 && path.length <= focusPathMaxLength)
    .slice(0, explorationFocusPathLimit)
  return bounded.length > 0 ? bounded : undefined
}

/**
 * The structured output requested from the model. It is flat (no unions) so
 * every provider's structured output mode accepts it; the loop validates the
 * response again with {@link explorationTurnSchema}.
 */
export const explorationTurnModelSchema = z.object({
  pageSummary: z
    .string()
    .describe('One sentence describing the current page and its state'),
  findings: z
    .array(
      z.object({
        title: z
          .string()
          .describe('Short name of the problem, such as "Cart total is wrong"'),
        severity: z
          .enum(explorationSeverities)
          .describe(
            'critical: data loss or a blocked core flow; high: wrong result in a core flow; medium: wrong or missing content; low: minor issue',
          ),
        expected: z
          .string()
          .describe('What a user would expect to see, quoting exact text'),
        actual: z
          .string()
          .describe('What the page actually shows, quoting exact text'),
      }),
    )
    .describe('Problems visible on the current page now; empty when none'),
  done: z
    .boolean()
    .describe('True when the goal is covered or nothing useful is left to try'),
  nextAction: z
    .string()
    .describe(
      'The single next user action as a short instruction, such as "Click the Add to cart button for the notebook"; empty when done',
    ),
})

/** A model response as Stagehand returns it, before the loop validates its limits. */
export type WebExplorationTurnDraft = z.infer<typeof explorationTurnModelSchema>

const boundedText = (max: number) => z.string().trim().max(max)

/** Validation of a model turn. Anything else is recorded as a failed step. */
export const explorationTurnSchema = z.object({
  pageSummary: boundedText(1_000),
  findings: z
    .array(
      z.object({
        title: boundedText(300).min(1),
        severity: z.enum(explorationSeverities),
        expected: boundedText(2_000),
        actual: boundedText(2_000),
      }),
    )
    .max(10),
  done: z.boolean(),
  nextAction: boundedText(500),
})

export type WebExplorationTurn = z.infer<typeof explorationTurnSchema>

function list(values: readonly string[]): string {
  return values.length > 0
    ? values.map((value) => `- ${value}`).join('\n')
    : '(none)'
}

/** Renders the instruction for one exploration turn. */
export function explorationTurnInstruction(
  request: WebExplorationTurnRequest,
): string {
  return [
    'You are exploring a web application to find bugs, like a careful manual tester.',
    `Goal: ${request.goal?.trim() || 'Explore the main flows and look for problems.'}`,
    `Application start page: ${request.baseUrl}`,
    `Turn ${request.turn} of at most ${request.maxTurns}.`,
    `Actions so far:\n${list(request.history)}`,
    `Problems already reported (do not report them again):\n${list(request.reported)}`,
    ...(request.focusPaths?.length
      ? [
          `Files changed recently (a hint about which areas may be affected; explore elsewhere too when useful):\n${list(request.focusPaths)}`,
        ]
      : []),
    'Look at the current page. Report only problems you can see on this page now:',
    'wrong values or counts, broken or missing content, error messages, controls that do nothing,',
    "or behavior that contradicts the page's own text. For each, give what you expected and",
    'what the page actually shows, quoting exact text. Do not report style preferences.',
    'Then choose the single next action a user would take toward the goal.',
    'Never delete data, pay, purchase, sign out, or submit forms that send data elsewhere.',
    'Set done to true when the goal is covered or nothing useful is left to try.',
  ].join('\n')
}
