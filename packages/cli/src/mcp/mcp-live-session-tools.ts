import { z } from 'zod'
import {
  type LiveSessions,
  liveSessionLimits,
  maxOpenLiveSessions,
} from './mcp-live-sessions'
import type { McpToolAnnotations } from './mcp-protocol'
import type { SecretRedactor } from './mcp-redaction'
import type { defineTool, RegisteredTool } from './mcp-tools'

const sessionIdSchema = z
  .string()
  .min(1)
  .max(64)
  .describe('Live session id, as returned by open_session.')

const instructionSchema = z.string().trim().min(1).max(2_000)

const browserAction = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} satisfies McpToolAnnotations

const pageRead = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} satisfies McpToolAnnotations

function limit(
  bounds: { minimum: number; maximum: number; default: number },
  description: string,
) {
  return z
    .number()
    .int()
    .min(bounds.minimum)
    .max(bounds.maximum)
    .default(bounds.default)
    .describe(description)
}

/**
 * Tools that drive a live browser for a coding agent. They act only through
 * the web adapter in natural language; none of them runs code. Text output
 * passes the MCP redaction guard like every other tool.
 */
export function liveSessionTools(
  sessions: LiveSessions,
  define: typeof defineTool,
  redactor: SecretRedactor,
): RegisteredTool[] {
  return [
    define({
      name: 'open_session',
      title: 'Open a live browser session',
      description: `Open a browser on a web execution target profile and go to its base URL (or path on the same origin). Returns a sessionId for observe, act, locate, screenshot, and close_session. A session closes after idleTimeoutMs without a call and at maxDurationMs in total; at most ${maxOpenLiveSessions} are open at once, and all close when the server stops. Web profiles only; mobile is not supported. The application must already be running. Nothing is persisted and no Specification is written.`,
      annotations: browserAction,
      input: z
        .object({
          profile: z
            .string()
            .min(1)
            .optional()
            .describe(
              'Web execution target profile id. Optional when the project has one web profile.',
            ),
          path: z
            .string()
            .max(2_000)
            .optional()
            .describe('Path to open on the base URL origin, such as "/cart".'),
          idleTimeoutMs: limit(
            liveSessionLimits.idleTimeoutMs,
            'Close the session after this long without a call.',
          ),
          maxDurationMs: limit(
            liveSessionLimits.maxDurationMs,
            'Close the session this long after it opened.',
          ),
        })
        .strict(),
      async run(input, signal) {
        return { structured: await sessions.open(input, signal) }
      },
    }),
    define({
      name: 'observe',
      title: 'Observe the page',
      description:
        'Read the current page of a live session as an accessibility tree (one node per line with its role and name), plus its URL and title. No model call. Known secret and credential values are shown as <redacted>.',
      annotations: pageRead,
      input: z
        .object({
          sessionId: sessionIdSchema,
          maxChars: z
            .number()
            .int()
            .min(1_000)
            .max(200_000)
            .default(20_000)
            .describe('Return at most this many characters of the tree.'),
        })
        .strict(),
      async run(input, signal) {
        const snapshot = await sessions.observe(input.sessionId, signal)
        const truncated = snapshot.tree.length > input.maxChars
        return {
          structured: {
            sessionId: input.sessionId,
            url: snapshot.url,
            title: snapshot.title,
            snapshot: truncated
              ? redactor.truncatedText(snapshot.tree.slice(0, input.maxChars))
              : snapshot.tree,
            truncated,
          },
        }
      },
    }),
    define({
      name: 'act',
      title: 'Act on the page',
      description:
        'Perform one action described in natural language, such as "click the Add to cart button for the notebook", through the web adapter: one model call finds the element, then the action runs. Returns whether it succeeded and the URL after it. Write the instruction like a When step. Secret handles and secret values are refused; live sessions never fill secrets.',
      annotations: browserAction,
      input: z
        .object({
          sessionId: sessionIdSchema,
          instruction: instructionSchema.describe(
            'The action, in the words of a When step.',
          ),
        })
        .strict(),
      async run(input, signal) {
        return {
          structured: await sessions.act(
            input.sessionId,
            input.instruction,
            signal,
          ),
        }
      },
    }),
    define({
      name: 'locate',
      title: 'Locate elements',
      description:
        'Find the elements that match a natural-language description without acting on them: one model call. Returns up to 5 candidates with a description, a selector, and the action method the adapter would use.',
      annotations: pageRead,
      input: z
        .object({
          sessionId: sessionIdSchema,
          description: instructionSchema.describe(
            'The element to find, such as "the cart count".',
          ),
        })
        .strict(),
      async run(input, signal) {
        return {
          structured: await sessions.locate(
            input.sessionId,
            input.description,
            signal,
          ),
        }
      },
    }),
    define({
      name: 'screenshot',
      title: 'Take a screenshot',
      description:
        'Capture the current page of a live session as a PNG image. No model call.',
      annotations: pageRead,
      input: z
        .object({
          sessionId: sessionIdSchema,
          fullPage: z
            .boolean()
            .default(false)
            .describe('Capture the whole page instead of the viewport.'),
        })
        .strict(),
      async run(input, signal) {
        const png = await sessions.screenshot(
          input.sessionId,
          input.fullPage,
          signal,
        )
        return {
          structured: { sessionId: input.sessionId, mimeType: 'image/png' },
          images: [
            {
              data: Buffer.from(png).toString('base64'),
              mimeType: 'image/png',
            },
          ],
        }
      },
    }),
    define({
      name: 'close_session',
      title: 'Close a live session',
      description: 'Close a live browser session and its browser.',
      annotations: { ...browserAction, idempotentHint: true },
      input: z.object({ sessionId: sessionIdSchema }).strict(),
      async run(input) {
        return { structured: await sessions.close(input.sessionId) }
      },
    }),
  ]
}
