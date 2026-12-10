import { ClientLLMSchema } from '@browserbasehq/stagehand'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { stagehandModelFor } from '../../../../src/adapter/automation/stagehand-factory'
import { validateWebAdapterOptions } from '../../../../index'

interface StubState {
  requests: { path: string; authorization: string | null; body: unknown }[]
  answer: () => Response
}

/** An OpenAI-compatible endpoint (for example Ollama) on 127.0.0.1. */
describe('OpenAI-compatible model endpoint', () => {
  const stub: StubState = { requests: [], answer: () => new Response() }
  let server: ReturnType<typeof Bun.serve>
  let baseURL = ''

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        stub.requests.push({
          path: new URL(request.url).pathname,
          authorization: request.headers.get('authorization'),
          body: await request.json(),
        })
        return stub.answer()
      },
    })
    baseURL = `http://127.0.0.1:${server.port}/v1/`
  })

  beforeEach(() => {
    stub.requests = []
  })

  afterAll(async () => {
    await server.stop(true)
  })

  /** The client as Stagehand sees it: its schema validates input and output. */
  function client(apiKey?: string) {
    const model = stagehandModelFor({
      model: { name: 'llama3.1', baseURL },
      modelApiKey: apiKey,
    })
    return ClientLLMSchema.parse(model)
  }

  test('maps a structured request and its usage to Stagehand', async () => {
    stub.answer = () =>
      Response.json({
        choices: [
          {
            finish_reason: 'stop',
            message: { content: '{"meetsExpectation":true}' },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 },
      })

    const result = await client('sk-gateway').generate({
      systemPrompt: 'You check web pages.',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Is the receipt visible?' },
            { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
          ],
        },
      ],
      responseFormat: {
        type: 'json_schema',
        name: 'verification',
        schema: { type: 'object' },
      },
    })

    expect(result).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: '{"meetsExpectation":true}' }],
      stopReason: 'stop',
      usage: { inputTokens: 120, outputTokens: 8, totalTokens: 128 },
      outputFormat: 'json_schema',
      structuredContent: { meetsExpectation: true },
    })
    expect(stub.requests).toEqual([
      {
        path: '/v1/chat/completions',
        authorization: 'Bearer sk-gateway',
        body: {
          model: 'llama3.1',
          messages: [
            { role: 'system', content: 'You check web pages.' },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Is the receipt visible?' },
                {
                  type: 'image_url',
                  image_url: { url: 'data:image/png;base64,aGVsbG8=' },
                },
              ],
            },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'verification', schema: { type: 'object' } },
          },
        },
      },
    ])
  })

  test('round-trips tool calls and tool results', async () => {
    stub.answer = () =>
      Response.json({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call-2',
                  type: 'function',
                  function: { name: 'click', arguments: '{"selector":"#pay"}' },
                },
              ],
            },
          },
        ],
      })

    const result = await client().generate({
      messages: [
        { role: 'user', content: { type: 'text', text: 'Pay' } },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'call-1',
              name: 'snapshot',
              input: {},
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              toolUseId: 'call-1',
              content: [{ type: 'text', text: '<button id="pay">' }],
            },
          ],
        },
      ],
      tools: [
        {
          name: 'click',
          description: 'Click an element',
          inputSchema: { type: 'object', properties: { selector: {} } },
        },
      ],
      toolChoice: { mode: 'auto' },
    })

    expect(result).toEqual({
      role: 'assistant',
      content: [
        {
          type: 'tool_use',
          id: 'call-2',
          name: 'click',
          input: { selector: '#pay' },
        },
      ],
      stopReason: 'tool_calls',
      outputFormat: 'text',
    })
    const [request] = stub.requests
    expect(request?.authorization).toBeNull()
    expect(request?.body).toMatchObject({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Pay' }] },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call-1',
              type: 'function',
              function: { name: 'snapshot', arguments: '{}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call-1', content: '<button id="pay">' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'click',
            description: 'Click an element',
            parameters: { type: 'object', properties: { selector: {} } },
          },
        },
      ],
      tool_choice: 'auto',
    })
  })

  test('reports an error status without the key', async () => {
    stub.answer = () =>
      Response.json(
        { error: { message: 'Incorrect API key provided: sk-gateway' } },
        { status: 401 },
      )

    const failure = client('sk-gateway').generate({
      messages: [{ role: 'user', content: { type: 'text', text: 'Hi' } }],
    })

    await expect(failure).rejects.toThrow(
      `The model endpoint at http://127.0.0.1:${server.port} answered HTTP 401: Incorrect API key provided: <redacted>`,
    )
  })
})

describe('web.browser.model configuration', () => {
  test('accepts an endpoint with a key variable', () => {
    expect(
      validateWebAdapterOptions({
        baseUrl: 'http://localhost:3000',
        browser: {
          model: {
            name: 'openai/gpt-4o',
            baseURL: 'https://openrouter.ai/api/v1',
            apiKeyEnv: 'OPENROUTER_API_KEY',
          },
        },
      }).browser?.model,
    ).toEqual({
      name: 'openai/gpt-4o',
      baseURL: 'https://openrouter.ai/api/v1',
      apiKeyEnv: 'OPENROUTER_API_KEY',
    })
  })

  test.each([
    [
      { name: 'llama3.1', baseURL: 'http://localhost:11434/v1' },
      { modelName: 'openai/gpt-4.1' },
      'web.browser.model and web.browser.modelName cannot both be set',
    ],
    [
      { name: 'llama3.1', baseURL: 'http://user:secret@localhost:11434/v1' },
      {},
      'web.browser.model.baseURL must be an absolute HTTP(S) URL without a user name or password',
    ],
    [
      { name: 'x', baseURL: 'http://localhost/v1', apiKeyEnv: 'sk-live-123' },
      {},
      'web.browser.model.apiKeyEnv must be an environment variable name, not a key',
    ],
  ])('rejects %o', (model, extra, message) => {
    expect(() =>
      validateWebAdapterOptions({
        baseUrl: 'http://localhost:3000',
        browser: { model, ...extra },
      }),
    ).toThrow(message)
  })
})
