import { z } from 'zod'

const messageSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  result: z.record(z.string(), z.json()).optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
})

export type McpMessage = z.infer<typeof messageSchema>

const toolResultSchema = z.object({
  content: z.array(
    z.union([
      z.object({ type: z.literal('text'), text: z.string() }),
      z.object({
        type: z.literal('image'),
        data: z.string(),
        mimeType: z.string(),
      }),
    ]),
  ),
  structuredContent: z.record(z.string(), z.json()).optional(),
  isError: z.boolean().optional(),
})

export type McpToolCallResult = z.infer<typeof toolResultSchema>

export interface McpClientOptions {
  cmd: string[]
  cwd: string
  env: Record<string, string | undefined>
}

/** A scripted MCP client that drives `pickle mcp` over newline-delimited stdio. */
export function startMcpClient(options: McpClientOptions) {
  const child = Bun.spawn({
    ...options,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const stdoutLines: string[] = []
  const waiting = new Map<number, (message: McpMessage) => void>()
  let nextId = 1

  const stdoutDone = (async () => {
    const decoder = new TextDecoder()
    let buffered = ''
    for await (const chunk of child.stdout) {
      buffered += decoder.decode(chunk, { stream: true })
      let newline = buffered.indexOf('\n')
      while (newline >= 0) {
        const line = buffered.slice(0, newline)
        buffered = buffered.slice(newline + 1)
        newline = buffered.indexOf('\n')
        stdoutLines.push(line)
        const message = messageSchema.parse(JSON.parse(line))
        const id = z.number().safeParse(message.id)
        if (id.success) waiting.get(id.data)?.(message)
      }
    }
    if (buffered) stdoutLines.push(buffered)
  })()
  const stderr = new Response(child.stderr).text()

  function send(message: Record<string, z.core.util.JSONType>): void {
    void child.stdin.write(`${JSON.stringify(message)}\n`)
    void child.stdin.flush()
  }

  async function request(
    method: string,
    params?: Record<string, z.core.util.JSONType>,
  ): Promise<McpMessage> {
    const id = nextId++
    const response = new Promise<McpMessage>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${method} (${id})`)),
        20_000,
      )
      waiting.set(id, (message) => {
        clearTimeout(timer)
        waiting.delete(id)
        resolve(message)
      })
    })
    send(
      params
        ? { jsonrpc: '2.0', id, method, params }
        : { jsonrpc: '2.0', id, method },
    )
    return response
  }

  async function callTool(
    name: string,
    args: Record<string, z.core.util.JSONType> = {},
  ): Promise<McpToolCallResult> {
    const response = await request('tools/call', { name, arguments: args })
    if (response.error) {
      throw new Error(`${name} failed: ${response.error.message}`)
    }
    return toolResultSchema.parse(response.result)
  }

  return {
    send,
    request,
    callTool,
    stdoutLines,
    async close() {
      void child.stdin.end()
      const exitCode = await child.exited
      await stdoutDone
      return { exitCode, stderr: await stderr }
    },
  }
}
