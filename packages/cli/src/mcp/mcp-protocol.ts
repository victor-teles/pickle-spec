import { z } from 'zod'
import { errorMessage } from '../terminal/command-error'

/**
 * Hand-written Model Context Protocol server core: JSON-RPC 2.0 messages,
 * one per line, over a byte stream. It implements the `initialize` lifecycle
 * (protocol revisions 2024-11-05 through 2025-11-25), `ping`, `tools/list`,
 * and `tools/call`. Transport wiring lives in the command module.
 */

export const latestProtocolVersion = '2025-11-25'
export const supportedProtocolVersions = [
  latestProtocolVersion,
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const

export const jsonRpcErrorCodes = {
  parseError: -32_700,
  invalidRequest: -32_600,
  methodNotFound: -32_601,
  invalidParams: -32_602,
  internalError: -32_603,
} as const

export type JsonValue = z.core.util.JSONType
export type JsonObject = Record<string, JsonValue>

export const jsonObjectSchema = z.record(z.string(), z.json())

/**
 * Serializes a domain value to plain JSON, dropping `undefined` properties,
 * so tool results cross the protocol boundary as validated JSON.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- Accepts any domain object at the serialization boundary without the broad `object` parameter type.
export function toJsonObject<Value extends object>(value: Value): JsonObject {
  return jsonObjectSchema.parse(JSON.parse(JSON.stringify(value)))
}

const requestIdSchema = z.union([z.string(), z.number()])
type RequestId = z.infer<typeof requestIdSchema>

const requestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: requestIdSchema,
  method: z.string(),
  params: jsonObjectSchema.optional(),
})

const notificationSchema = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string(),
  params: jsonObjectSchema.optional(),
})

const responseSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([requestIdSchema, z.null()]),
})

const initializeParamsSchema = z.object({
  protocolVersion: z.string(),
  capabilities: jsonObjectSchema,
  clientInfo: z.object({ name: z.string(), version: z.string() }).loose(),
})

const callToolParamsSchema = z.object({
  name: z.string(),
  arguments: jsonObjectSchema.optional(),
})

const cancelledParamsSchema = z.object({
  requestId: requestIdSchema,
  reason: z.string().optional(),
})

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export interface McpToolResult {
  content: McpContent[]
  structuredContent?: JsonObject
  isError?: boolean
}

export interface McpToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export interface McpToolDescriptor {
  name: string
  title: string
  description: string
  inputSchema: JsonObject
  annotations?: McpToolAnnotations
}

export type McpToolArguments = JsonObject

export interface McpToolRegistry {
  list(): McpToolDescriptor[]
  has(name: string): boolean
  call(
    name: string,
    input: McpToolArguments,
    signal: AbortSignal,
  ): Promise<McpToolResult>
}

export interface McpServerIdentity {
  name: string
  title: string
  version: string
}

export interface McpSessionOptions {
  server: McpServerIdentity
  instructions?: string
  tools: McpToolRegistry
  /** Writes one serialized JSON-RPC message; the session adds no framing. */
  send(message: string): void
  log(message: string): void
}

export interface McpSession {
  /** Handles one newline-delimited message. Resolves after its response is sent. */
  receive(line: string): Promise<void>
  /** Aborts every in-flight request. */
  close(): void
}

type JsonRpcError = { code: number; message: string; data?: JsonValue }

class McpRequestError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
}

function negotiateProtocolVersion(requested: string): string {
  return supportedProtocolVersions.find((version) => version === requested)
    ? requested
    : latestProtocolVersion
}

function parseParams<Value>(
  schema: z.ZodType<Value>,
  params: JsonObject | undefined,
  method: string,
): Value {
  const parsed = schema.safeParse(params ?? {})
  if (!parsed.success) {
    throw new McpRequestError(
      jsonRpcErrorCodes.invalidParams,
      `Invalid ${method} params: ${z.prettifyError(parsed.error)}`,
    )
  }
  return parsed.data
}

export function createMcpSession(options: McpSessionOptions): McpSession {
  let initialized = false
  const inFlight = new Map<RequestId, AbortController>()

  const respond = (id: RequestId | null, result: JsonObject) =>
    options.send(JSON.stringify({ jsonrpc: '2.0', id, result }))
  const fail = (id: RequestId | null, error: JsonRpcError) =>
    options.send(JSON.stringify({ jsonrpc: '2.0', id, error }))

  function initialize(params: JsonObject | undefined) {
    const input = parseParams(initializeParamsSchema, params, 'initialize')
    initialized = true
    return toJsonObject({
      protocolVersion: negotiateProtocolVersion(input.protocolVersion),
      capabilities: { tools: { listChanged: false } },
      serverInfo: options.server,
      instructions: options.instructions,
    })
  }

  async function callTool(
    params: JsonObject | undefined,
    signal: AbortSignal,
  ): Promise<JsonObject> {
    const input = parseParams(callToolParamsSchema, params, 'tools/call')
    if (!options.tools.has(input.name)) {
      throw new McpRequestError(
        jsonRpcErrorCodes.invalidParams,
        `Unknown tool: ${input.name}`,
      )
    }
    const result = await options.tools.call(
      input.name,
      input.arguments ?? {},
      signal,
    )
    return toJsonObject(result)
  }

  async function dispatch(
    method: string,
    params: JsonObject | undefined,
    signal: AbortSignal,
  ): Promise<JsonObject> {
    if (method === 'initialize') return initialize(params)
    if (method === 'ping') return {}
    if (!initialized) {
      throw new McpRequestError(
        jsonRpcErrorCodes.invalidRequest,
        `Server is not initialized; send initialize before ${method}`,
      )
    }
    if (method === 'tools/list') {
      return toJsonObject({ tools: options.tools.list() })
    }
    if (method === 'tools/call') return callTool(params, signal)
    throw new McpRequestError(
      jsonRpcErrorCodes.methodNotFound,
      `Method not found: ${method}`,
    )
  }

  async function handleRequest(request: z.infer<typeof requestSchema>) {
    const controller = new AbortController()
    inFlight.set(request.id, controller)
    try {
      const result = await dispatch(
        request.method,
        request.params,
        controller.signal,
      )
      if (!controller.signal.aborted) respond(request.id, result)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof McpRequestError) {
        fail(request.id, { code: error.code, message: error.message })
        return
      }
      options.log(`MCP ${request.method} failed: ${errorMessage(error)}`)
      fail(request.id, {
        code: jsonRpcErrorCodes.internalError,
        message: errorMessage(error),
      })
    } finally {
      inFlight.delete(request.id)
    }
  }

  function handleNotification(
    notification: z.infer<typeof notificationSchema>,
  ) {
    if (notification.method === 'notifications/cancelled') {
      const parsed = cancelledParamsSchema.safeParse(notification.params)
      if (parsed.success) inFlight.get(parsed.data.requestId)?.abort()
    }
    // notifications/initialized and unknown notifications need no reply.
  }

  return {
    async receive(line) {
      if (!line.trim()) return
      let message: JsonValue
      try {
        message = z.json().parse(JSON.parse(line))
      } catch {
        fail(null, {
          code: jsonRpcErrorCodes.parseError,
          message: 'Parse error: each line must be one JSON-RPC message',
        })
        return
      }
      const request = requestSchema.safeParse(message)
      if (request.success) return handleRequest(request.data)
      const notification = notificationSchema.safeParse(message)
      if (notification.success) return handleNotification(notification.data)
      // Responses to server-initiated requests are not expected; ignore them.
      if (responseSchema.safeParse(message).success) return
      const id = z.object({ id: requestIdSchema }).safeParse(message)
      fail(id.success ? id.data.id : null, {
        code: jsonRpcErrorCodes.invalidRequest,
        message: 'Invalid Request: expected a JSON-RPC 2.0 request object',
      })
    },
    close() {
      for (const controller of inFlight.values()) controller.abort()
      inFlight.clear()
    },
  }
}

export interface LineDecoder {
  push(chunk: Uint8Array): void
  end(): void
}

/** Splits a UTF-8 byte stream into newline-delimited messages. */
export function createLineDecoder(onLine: (line: string) => void): LineDecoder {
  const decoder = new TextDecoder()
  let buffered = ''
  const flush = () => {
    let newline = buffered.indexOf('\n')
    while (newline >= 0) {
      onLine(buffered.slice(0, newline).replace(/\r$/, ''))
      buffered = buffered.slice(newline + 1)
      newline = buffered.indexOf('\n')
    }
  }
  return {
    push(chunk) {
      buffered += decoder.decode(chunk, { stream: true })
      flush()
    },
    end() {
      buffered += decoder.decode()
      flush()
      if (buffered.trim()) onLine(buffered)
      buffered = ''
    },
  }
}
