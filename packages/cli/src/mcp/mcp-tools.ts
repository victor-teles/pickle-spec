import { specificationStates } from '@pickle-spec/spec'
import { z } from 'zod'
import { errorMessage } from '../terminal/command-error'
import { explorationTools } from './mcp-exploration-tools'
import { liveSessionTools } from './mcp-live-session-tools'
import type { McpProject } from './mcp-project'
import {
  type JsonObject,
  jsonObjectSchema,
  type McpContent,
  type McpToolAnnotations,
  type McpToolDescriptor,
  type McpToolRegistry,
  type McpToolResult,
  toJsonObject,
} from './mcp-protocol'
import type { SecretRedactor } from './mcp-redaction'
import { suiteHealthTool } from './mcp-suite-health'

const testResultStates = [
  'passed',
  'failed',
  'skipped',
  'cancelled',
  'infrastructure-error',
] as const

type ToolOutput = {
  structured: object
  images?: { data: string; mimeType: string }[]
}

export type RegisteredTool = {
  descriptor: McpToolDescriptor
  call(input: JsonObject, signal: AbortSignal): Promise<ToolOutput>
}

type ToolDefinition<Schema extends z.ZodType> = {
  name: string
  title: string
  description: string
  annotations: McpToolAnnotations
  input: Schema
  run(input: z.output<Schema>, signal: AbortSignal): Promise<ToolOutput>
}

function inputJsonSchema(schema: z.ZodType): JsonObject {
  const { $schema: _dialect, ...jsonSchema } = toJsonObject(
    z.toJSONSchema(schema, { io: 'input' }),
  )
  return jsonSchema
}

export function defineTool<Schema extends z.ZodType>(
  definition: ToolDefinition<Schema>,
): RegisteredTool {
  return {
    descriptor: {
      name: definition.name,
      title: definition.title,
      description: definition.description,
      inputSchema: inputJsonSchema(definition.input),
      annotations: { title: definition.title, ...definition.annotations },
    },
    async call(input, signal) {
      const parsed = definition.input.safeParse(input)
      if (!parsed.success) {
        throw new Error(
          `Invalid arguments for ${definition.name}: ${z.prettifyError(parsed.error)}`,
        )
      }
      return definition.run(parsed.data, signal)
    },
  }
}

const runIdSchema = z
  .string()
  .min(1)
  .regex(/^[^/\\]+$/, 'A test run id cannot contain path separators')
  .refine((value) => value !== '.' && value !== '..', 'Invalid test run id')
  .describe('Test run id, as returned by start_run or list_runs.')

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} satisfies McpToolAnnotations

function projectTools(
  project: McpProject,
  redactor: SecretRedactor,
): RegisteredTool[] {
  return [
    defineTool({
      name: 'list_specifications',
      title: 'List Specifications',
      description:
        'List the project Specifications (Gherkin Feature files) with their Scenarios, plus configured suites and execution target profiles. Scenario ids can be passed to start_run.scenarioIds.',
      annotations: readOnly,
      input: z.object({}).strict(),
      async run() {
        return { structured: await project.listSpecifications() }
      },
    }),
    defineTool({
      name: 'check_readiness',
      title: 'Check readiness',
      description:
        'Run the same checks as `pickle doctor`: project files, model API key, application URL, browser, and mobile environments. Returns each check as passed, failed (with advice), or skipped.',
      annotations: { ...readOnly, idempotentHint: false, openWorldHint: true },
      input: z.object({}).strict(),
      async run() {
        return { structured: await project.checkReadiness() }
      },
    }),
    defineTool({
      name: 'start_run',
      title: 'Start a test run',
      description:
        'Start a test run with the `pickle run` selection options and return its id immediately. The run is persisted like any `pickle run` and appears in `pickle studio`. Poll get_run or get_run_events for progress, then read get_test_results.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      input: z
        .object({
          specifications: z
            .string()
            .min(1)
            .optional()
            .describe(
              'Specification path or glob, like `pickle run [specifications]`. Defaults to the configured specifications.',
            ),
          suite: z.string().min(1).optional().describe('Named test suite.'),
          profiles: z
            .array(z.string().min(1))
            .optional()
            .describe('Execution target profile ids.'),
          tag: z.string().min(1).optional().describe('Gherkin tag expression.'),
          scenario: z
            .string()
            .min(1)
            .optional()
            .describe('Scenario name query.'),
          scenarioIds: z
            .array(z.string().min(1))
            .optional()
            .describe('Scenario ids from list_specifications.'),
          states: z
            .array(z.enum(specificationStates))
            .optional()
            .describe('Specification states to include.'),
          rerun: runIdSchema
            .optional()
            .describe('Create the run from this earlier test run.'),
          failures: z
            .boolean()
            .optional()
            .describe('With rerun, select only the source failures.'),
          cacheOnly: z
            .boolean()
            .optional()
            .describe(
              'Require Replay from the Execution cache; never run model inference.',
            ),
          refreshCache: z
            .boolean()
            .optional()
            .describe('Refresh the Execution cache through Adaptive mode.'),
        })
        .strict()
        .refine((input) => !(input.failures && !input.rerun), {
          message: 'failures requires rerun',
          path: ['failures'],
        })
        .refine((input) => !(input.cacheOnly && input.refreshCache), {
          message: 'cacheOnly cannot be combined with refreshCache',
          path: ['cacheOnly'],
        }),
      async run(input) {
        return { structured: await project.startRun(input) }
      },
    }),
    defineTool({
      name: 'cancel_run',
      title: 'Cancel a test run',
      description:
        'Cancel a test run that this `pickle mcp` process started and wait for its evidence to be finalized.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z.object({ runId: runIdSchema }).strict(),
      async run(input) {
        return { structured: await project.cancelRun(input.runId) }
      },
    }),
    defineTool({
      name: 'get_run',
      title: 'Get test run status',
      description:
        'Read a test run: status (running or finished), state, totals, and one line per Test result with its state, flaky flag, execution mode, Cache outcome, and inference count exactly as recorded.',
      annotations: { ...readOnly, idempotentHint: false },
      input: z.object({ runId: runIdSchema }).strict(),
      async run(input) {
        return { structured: await project.getRun(input.runId) }
      },
    }),
    defineTool({
      name: 'get_run_events',
      title: 'Read run events',
      description:
        'Read run events after a sequence number. Pass the returned nextSequence as afterSequence to continue. Set waitMs to wait for new events while the run is in progress.',
      annotations: { ...readOnly, idempotentHint: false },
      input: z
        .object({
          runId: runIdSchema,
          afterSequence: z
            .number()
            .int()
            .min(0)
            .default(0)
            .describe('Return events with a greater sequence number.'),
          limit: z.number().int().min(1).max(500).default(100),
          waitMs: z
            .number()
            .int()
            .min(0)
            .max(30_000)
            .default(0)
            .describe('Wait up to this long for new events.'),
        })
        .strict(),
      async run(input, signal) {
        return { structured: await project.getRunEvents(input, signal) }
      },
    }),
    defineTool({
      name: 'get_test_results',
      title: 'Get test results',
      description:
        'Read the full Test results of a run: attempts, steps, messages, diagnostics, evidence availability, and artifact paths. Visual comparison steps include a visual record with the outcome, baseline path, pixel counts, and the names of their expected, actual, and diff screenshots. Filter by result state.',
      annotations: { ...readOnly, idempotentHint: false },
      input: z
        .object({
          runId: runIdSchema,
          states: z
            .array(z.enum(testResultStates))
            .optional()
            .describe('Only return results in these states.'),
        })
        .strict(),
      async run(input) {
        return {
          structured: await project.getTestResults(input.runId, input.states),
        }
      },
    }),
    defineTool({
      name: 'list_runs',
      title: 'List recent test runs',
      description:
        'List recent persisted test runs, newest first, including runs from `pickle run`, `pickle studio`, and `pickle explore`. Exploration runs carry `exploration.role` "explore"; finding confirmation runs carry "confirm" with the exploration run and finding ids.',
      annotations: { ...readOnly, idempotentHint: false },
      input: z
        .object({ limit: z.number().int().min(1).max(100).default(20) })
        .strict(),
      async run(input) {
        return { structured: await project.listRuns(input.limit) }
      },
    }),
    defineTool(suiteHealthTool(project)),
    defineTool({
      name: 'get_exploration_findings',
      title: 'Get exploration findings',
      description:
        'Read the findings of a `pickle explore` run: goal, why it stopped, and each finding with severity, expected and actual behavior, and steps to reproduce, plus the latest confirmation status of each finding. Findings are unconfirmed until a proposed Scenario fails on the current app. Read-only: start_exploration starts an exploration; proposing Specifications happens in Studio.',
      annotations: { ...readOnly, idempotentHint: false },
      input: z.object({ runId: runIdSchema }).strict(),
      async run(input) {
        return { structured: await project.getExplorationFindings(input.runId) }
      },
    }),
    defineTool({
      name: 'get_failure_trace',
      title: 'Get failure traces',
      description:
        'Read the Markdown failure trace of each failed or infrastructure-error result of a run: step states, why Replay stopped and how Adaptive mode took over, the Cache write, the error, screenshot paths, and the last application log lines. `path` is the trace.md file written when the run finished. Filter by scenarioId and profile.',
      annotations: { ...readOnly, idempotentHint: false },
      input: z
        .object({
          runId: runIdSchema,
          scenarioId: z
            .string()
            .min(1)
            .optional()
            .describe(
              'Only this Scenario id, from get_run or get_test_results.',
            ),
          profile: z
            .string()
            .min(1)
            .optional()
            .describe('Only this execution target profile id.'),
        })
        .strict(),
      async run(input) {
        return {
          structured: await project.getFailureTraces(input.runId, {
            scenarioId: input.scenarioId,
            profileId: input.profile,
          }),
        }
      },
    }),
    defineTool({
      name: 'get_artifact',
      title: 'Get a test artifact',
      description:
        'Read a test artifact recorded by a run, using a path from get_test_results. Returns metadata; text artifacts include their content, images are returned as image content, and other binary artifacts return their local path.',
      annotations: readOnly,
      input: z
        .object({
          runId: runIdSchema,
          path: z.string().min(1).describe('Artifact path from the results.'),
          maxTextBytes: z.number().int().min(1).max(1_048_576).default(262_144),
        })
        .strict(),
      async run(input) {
        const read = await project.readArtifact(
          input.runId,
          input.path,
          input.maxTextBytes,
        )
        if (read.delivery === 'image') {
          return {
            structured: { artifact: read.artifact, delivery: 'image' },
            images: [{ data: read.data, mimeType: read.mimeType }],
          }
        }
        if (read.delivery === 'text' && read.truncated) {
          return {
            structured: { ...read, text: redactor.truncatedText(read.text) },
          }
        }
        return { structured: read }
      },
    }),
  ]
}

export function createPickleToolRegistry(
  project: McpProject,
  redactor: SecretRedactor,
): McpToolRegistry {
  const tools = new Map(
    [
      ...projectTools(project, redactor),
      ...explorationTools(project, defineTool),
      ...liveSessionTools(project.liveSessions, defineTool, redactor),
    ].map((tool) => [tool.descriptor.name, tool]),
  )
  return {
    list: () => [...tools.values()].map((tool) => tool.descriptor),
    has: (name) => tools.has(name),
    async call(name, input, signal): Promise<McpToolResult> {
      const tool = tools.get(name)
      if (!tool) throw new Error(`Unknown tool: ${name}`)
      try {
        const output = await tool.call(input, signal)
        const structured = jsonObjectSchema.parse(
          redactor.json(toJsonObject(output.structured)),
        )
        const content: McpContent[] = [
          { type: 'text', text: JSON.stringify(structured, null, 2) },
        ]
        for (const image of output.images ?? []) {
          content.push({ type: 'image', ...image })
        }
        return { content, structuredContent: structured }
      } catch (error) {
        return {
          content: [{ type: 'text', text: redactor.text(errorMessage(error)) }],
          isError: true,
        }
      }
    },
  }
}
