import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  createLineDecoder,
  createMcpSession,
  jsonRpcErrorCodes,
  latestProtocolVersion,
  type McpToolRegistry,
} from '../../../src/mcp/mcp-protocol'

const responseSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]),
  result: z.record(z.string(), z.json()).optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
})

type Response = z.infer<typeof responseSchema>

const echoTools: McpToolRegistry = {
  list: () => [
    {
      name: 'echo',
      title: 'Echo',
      description: 'Echo the arguments.',
      inputSchema: { type: 'object' },
    },
    {
      name: 'wait',
      title: 'Wait',
      description: 'Wait until cancelled.',
      inputSchema: { type: 'object' },
    },
  ],
  has: (name) => name === 'echo' || name === 'wait',
  async call(name, input, signal) {
    if (name === 'wait') {
      await new Promise((finish) => {
        signal.addEventListener('abort', finish, { once: true })
      })
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(input) }],
      structuredContent: input,
    }
  },
}

function session(tools: McpToolRegistry = echoTools) {
  const sent: Response[] = []
  const mcp = createMcpSession({
    server: { name: 'pickle-spec', title: 'Pickle Spec', version: '0.0.0' },
    instructions: 'Use the tools.',
    tools,
    send: (message) => sent.push(responseSchema.parse(JSON.parse(message))),
    log: () => {},
  })
  const request = async (
    id: number,
    method: string,
    params?: Record<string, z.core.util.JSONType>,
  ) => {
    await mcp.receive(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    return sent.find((response) => response.id === id)
  }
  const initialize = (protocolVersion = latestProtocolVersion) =>
    request(0, 'initialize', {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' },
    })
  return { mcp, sent, request, initialize }
}

describe('MCP line framing', () => {
  test('splits newline-delimited messages across chunk boundaries', () => {
    const lines: string[] = []
    const decoder = createLineDecoder((line) => lines.push(line))
    const encoder = new TextEncoder()
    decoder.push(encoder.encode('{"a":1}\n{"b":'))
    decoder.push(encoder.encode('"é"}\r\n'))
    const multibyte = encoder.encode('{"c":"ü"}')
    decoder.push(multibyte.slice(0, 7))
    decoder.push(multibyte.slice(7))
    decoder.end()
    expect(lines).toEqual(['{"a":1}', '{"b":"é"}', '{"c":"ü"}'])
  })
})

describe('MCP session', () => {
  test('negotiates the requested protocol version when supported', async () => {
    const { initialize } = session()
    const response = await initialize('2025-06-18')
    expect(response?.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'pickle-spec', version: '0.0.0' },
      instructions: 'Use the tools.',
    })
  })

  test('answers an unsupported protocol version with the latest supported one', async () => {
    const { initialize } = session()
    const response = await initialize('1999-01-01')
    expect(response?.result?.protocolVersion).toBe(latestProtocolVersion)
  })

  test('rejects requests before initialize except ping', async () => {
    const { request } = session()
    expect((await request(1, 'ping'))?.result).toEqual({})
    expect((await request(2, 'tools/list'))?.error?.code).toBe(
      jsonRpcErrorCodes.invalidRequest,
    )
  })

  test('lists and calls tools after initialize', async () => {
    const { initialize, request } = session()
    await initialize()
    const listed = await request(1, 'tools/list')
    expect(listed?.result).toMatchObject({
      tools: [{ name: 'echo' }, { name: 'wait' }],
    })
    const called = await request(2, 'tools/call', {
      name: 'echo',
      arguments: { value: 'x' },
    })
    expect(called?.result).toEqual({
      content: [{ type: 'text', text: '{"value":"x"}' }],
      structuredContent: { value: 'x' },
    })
  })

  test('reports unknown tools, unknown methods, and bad params as protocol errors', async () => {
    const { initialize, request } = session()
    await initialize()
    expect(
      (await request(1, 'tools/call', { name: 'missing' }))?.error?.code,
    ).toBe(jsonRpcErrorCodes.invalidParams)
    expect((await request(2, 'tools/call', {}))?.error?.code).toBe(
      jsonRpcErrorCodes.invalidParams,
    )
    expect((await request(3, 'resources/list'))?.error?.code).toBe(
      jsonRpcErrorCodes.methodNotFound,
    )
    // Stateless-era clients probe with server/discover, then fall back to initialize.
    expect((await request(4, 'server/discover'))?.error?.code).toBe(
      jsonRpcErrorCodes.methodNotFound,
    )
  })

  test('rejects malformed input without a usable id', async () => {
    const { mcp, sent } = session()
    await mcp.receive('{not json')
    await mcp.receive('[]')
    await mcp.receive('{"jsonrpc":"1.0","id":7,"method":"ping"}')
    expect(sent.map(({ id, error }) => [id, error?.code])).toEqual([
      [null, jsonRpcErrorCodes.parseError],
      [null, jsonRpcErrorCodes.invalidRequest],
      [7, jsonRpcErrorCodes.invalidRequest],
    ])
  })

  test('does not answer notifications or client responses', async () => {
    const { initialize, mcp, sent } = session()
    await initialize()
    await mcp.receive('{"jsonrpc":"2.0","method":"notifications/initialized"}')
    await mcp.receive('{"jsonrpc":"2.0","id":99,"result":{}}')
    await mcp.receive('')
    expect(sent).toHaveLength(1)
  })

  test('cancels an in-flight tool call without answering it', async () => {
    const { initialize, mcp, sent } = session()
    await initialize()
    const pending = mcp.receive(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'wait', arguments: {} },
      }),
    )
    await mcp.receive(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 5, reason: 'user' },
      }),
    )
    await pending
    expect(sent.some((response) => response.id === 5)).toBe(false)
  })
})
