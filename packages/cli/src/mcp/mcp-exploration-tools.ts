import { sessionNamePattern } from '@pickle-spec/spec'
import {
  defaultExplorationMaxSteps,
  defaultExplorationTimeoutMs,
} from '@pickle-spec/web'
import { z } from 'zod'
import {
  startedExplorationMaxSteps,
  startedExplorationMaxTimeoutMs,
  startedExplorationMinTimeoutMs,
} from '../explore/exploration-start'
import type { McpProject } from './mcp-project'
import type { defineTool, RegisteredTool } from './mcp-tools'

const confirmationMessage =
  'start_exploration calls the model up to twice per step (up to 2 × maxSteps calls). Pass confirm: true to start it.'

/**
 * Tools that start an exploration. Kept apart from the read and run tools so
 * the cost-bearing start stays easy to audit. Output passes through the same
 * MCP redaction guard as every other tool.
 */
export function explorationTools(
  project: McpProject,
  define: typeof defineTool,
): RegisteredTool[] {
  return [
    define({
      name: 'start_exploration',
      title: 'Start an exploration',
      description:
        'Start `pickle explore`: the model drives the running web application with no Specification and records findings as a persisted Test run. This calls the model up to twice per step (at most 2 × maxSteps model calls, each billed by the provider), so it requires confirm: true. Only a local base URL (localhost, 127.0.0.0/8, ::1) can be explored; there is no remote override here. One exploration runs at a time per project. Returns the run id at once: poll get_run, cancel with cancel_run, then read get_exploration_findings. Writes nothing to the project.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      input: z
        .object({
          confirm: z
            .literal(true, { error: confirmationMessage })
            .describe(
              'Must be true: confirms that the exploration calls the model.',
            ),
          goal: z
            .string()
            .trim()
            .min(1)
            .max(500)
            .optional()
            .describe('What to explore, such as "checkout with two items".'),
          profile: z
            .string()
            .min(1)
            .optional()
            .describe(
              'Web execution target profile id. Optional when the project has one web profile.',
            ),
          session: z
            .string()
            .regex(
              sessionNamePattern,
              'A session name uses letters, digits, hyphens, or underscores',
            )
            .optional()
            .describe(
              'Run the setup Scenario of this session first and explore signed in.',
            ),
          maxSteps: z
            .number()
            .int()
            .min(1)
            .max(startedExplorationMaxSteps)
            .default(defaultExplorationMaxSteps)
            .describe(
              'Maximum explorer steps; each makes at most two model calls.',
            ),
          timeoutMs: z
            .number()
            .int()
            .min(startedExplorationMinTimeoutMs)
            .max(startedExplorationMaxTimeoutMs)
            .default(defaultExplorationTimeoutMs)
            .describe('Time limit for the exploration in milliseconds.'),
          changedSince: z
            .string()
            .min(1)
            .max(256)
            .optional()
            .describe(
              'Git ref. The names of files changed since it (at most 50, no content) reach the model as a focus hint, never a limit.',
            ),
        })
        .strict(),
      async run(input) {
        const { confirm: _confirmed, ...request } = input
        return { structured: await project.startExploration(request) }
      },
    }),
  ]
}
