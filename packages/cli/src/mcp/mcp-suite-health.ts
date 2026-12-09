import {
  defaultSuiteHealthWindowSize,
  loadSuiteHealth,
  openTestRunStore,
  type SuiteHealth,
  type SuiteHealthQuery,
  suiteHealthSchema,
  suiteHealthWindowSizes,
} from '@pickle-spec/runner'
import { z } from 'zod'
import type { McpToolAnnotations } from './mcp-protocol'

/**
 * Suite health over persisted Test runs, with the query Studio's Runs page
 * sends to `GET /api/history/health`. The result is checked against the
 * shared suite health schema, so MCP and Studio serve the same contract.
 */
export async function loadProjectSuiteHealth(
  root: string,
  query: SuiteHealthQuery,
): Promise<SuiteHealth> {
  return suiteHealthSchema.parse(
    await loadSuiteHealth(openTestRunStore({ root }), query),
  )
}

const suiteHealthInput = z
  .object({
    runs: z
      .union(suiteHealthWindowSizes.map((size) => z.literal(size)))
      .default(defaultSuiteHealthWindowSize)
      .describe('Newest finished Test runs to count: 10, 20, or 50.'),
    suite: z
      .string()
      .min(1)
      .optional()
      .describe('Named test suite. Runs started without it are excluded.'),
    profile: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Execution target profile id. Keeps only its Test results; runs without any are excluded.',
      ),
    revision: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Application revision exactly as recorded, for example a value from window.revisions. Runs without a recorded revision are excluded while it is set.',
      ),
  })
  .strict()

const readHistory = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} satisfies McpToolAnnotations

/** The read-only `suite_health` tool, registered by `createPickleToolRegistry`. */
export function suiteHealthTool(project: {
  suiteHealth(query: SuiteHealthQuery): Promise<SuiteHealth>
}) {
  return {
    name: 'suite_health',
    title: 'Get suite health',
    description:
      'Measure suite health over the newest finished Test runs in local history, the same figures as the Studio Runs page: pass rate, flake rate, run and Scenario duration (median and p95), Cache hit rate, inferences, and measured cost. Every rate is a count with its denominator; an absent field means not recorded, never 0. Exploration and finding confirmation runs are not counted, and a merged run counts once in place of its shard runs. Filter by suite, execution target profile, and application revision; window.revisions lists the revisions the window records without the revision filter.',
    annotations: readHistory,
    input: suiteHealthInput,
    async run(input: z.output<typeof suiteHealthInput>) {
      return { structured: await project.suiteHealth(input) }
    },
  }
}
