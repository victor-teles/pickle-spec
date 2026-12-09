import { afterEach, describe, expect, test } from 'vitest'
import { checkModelAccess } from '../../../../index'

interface Recorded {
  url: string
  headers: Record<string, string>
  body: unknown
}

/** A provider stand-in that answers every request with `answer`. */
function provider(answer: () => Response) {
  const requests: Recorded[] = []
  const fetchModel = async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    requests.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: JSON.parse(String(init?.body)),
    })
    return answer()
  }
  return { requests, fetchModel: fetchModel as typeof fetch }
}

const ok = () => Response.json({})
const savedKeys = new Map<string, string | undefined>()

function withoutEnvironmentKey(name: string) {
  savedKeys.set(name, process.env[name])
  delete process.env[name]
}

afterEach(() => {
  for (const [name, value] of savedKeys) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  savedKeys.clear()
})

describe('checkModelAccess', () => {
  test.each([
    [
      'openai/gpt-4.1-mini',
      'https://api.openai.com/v1/chat/completions',
      { authorization: 'Bearer sk-test' },
      { model: 'gpt-4.1-mini' },
    ],
    [
      'groq/llama-3.3-70b-versatile',
      'https://api.groq.com/openai/v1/chat/completions',
      { authorization: 'Bearer sk-test' },
      { model: 'llama-3.3-70b-versatile' },
    ],
    [
      'anthropic/claude-sonnet-4-6',
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': 'sk-test', 'anthropic-version': '2023-06-01' },
      { model: 'claude-sonnet-4-6', max_tokens: 8 },
    ],
    [
      'google/gemini-2.5-flash',
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      { 'x-goog-api-key': 'sk-test' },
      { contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }] },
    ],
  ])(
    'sends one minimal request for %s',
    async (modelName, url, headers, body) => {
      const stub = provider(ok)

      const result = await checkModelAccess(
        { modelName, modelApiKey: 'sk-test' },
        stub.fetchModel,
      )

      expect(result).toEqual({
        status: 'accepted',
        model: modelName,
        message: `Model "${modelName}" answered and accepted the API key.`,
      })
      expect(stub.requests).toHaveLength(1)
      expect(stub.requests[0]?.url).toBe(url)
      expect(stub.requests[0]?.headers).toMatchObject(headers)
      expect(stub.requests[0]?.body).toMatchObject(body)
    },
  )

  test('classifies a rejected key and never echoes it', async () => {
    const stub = provider(() =>
      Response.json(
        { error: { message: 'Incorrect API key provided: sk-revoked' } },
        { status: 401 },
      ),
    )

    const result = await checkModelAccess(
      { modelName: 'openai/gpt-4.1', modelApiKey: 'sk-revoked' },
      stub.fetchModel,
    )

    expect(result).toEqual({
      status: 'rejected-key',
      model: 'openai/gpt-4.1',
      message:
        'The provider rejected the API key for model "openai/gpt-4.1" (HTTP 401): Incorrect API key provided: <redacted>',
    })
  })

  test('classifies an unknown model and other failures', async () => {
    const missing = await checkModelAccess(
      { modelName: 'openai/gpt-4.1', modelApiKey: 'sk-test' },
      provider(() => new Response('', { status: 404 })).fetchModel,
    )
    expect(missing.status).toBe('unknown-model')

    const unavailable = await checkModelAccess(
      { modelName: 'openai/gpt-4.1', modelApiKey: 'sk-test' },
      provider(() => new Response('', { status: 503 })).fetchModel,
    )
    expect(unavailable).toMatchObject({
      status: 'failed',
      message: 'The model check for "openai/gpt-4.1" got HTTP 503.',
    })

    const offline = await checkModelAccess(
      { modelName: 'openai/gpt-4.1', modelApiKey: 'sk-test' },
      provider(() => {
        throw new Error('connect ECONNREFUSED https://api.openai.com/v1?k=1')
      }).fetchModel,
    )
    expect(offline).toMatchObject({
      status: 'failed',
      message: 'Could not reach the model endpoint at https://api.openai.com',
    })
  })

  test('sends no request without a key', async () => {
    withoutEnvironmentKey('ANTHROPIC_API_KEY')
    const stub = provider(ok)

    const result = await checkModelAccess({}, stub.fetchModel)

    expect(result.status).toBe('missing-key')
    expect(stub.requests).toEqual([])
  })

  test('reads an OpenAI-compatible key from its apiKeyEnv variable', async () => {
    savedKeys.set('GATEWAY_KEY', process.env.GATEWAY_KEY)
    process.env.GATEWAY_KEY = 'sk-gateway'
    const stub = provider(ok)

    const result = await checkModelAccess(
      {
        model: {
          name: 'openai/gpt-4o',
          baseURL: 'https://gateway.example/api/v1',
          apiKeyEnv: 'GATEWAY_KEY',
        },
      },
      stub.fetchModel,
    )

    expect(result.status).toBe('accepted')
    expect(stub.requests[0]).toMatchObject({
      url: 'https://gateway.example/api/v1/chat/completions',
      headers: { authorization: 'Bearer sk-gateway' },
      body: { model: 'openai/gpt-4o' },
    })
  })

  test('checks a keyless local endpoint', async () => {
    const stub = provider(ok)

    const result = await checkModelAccess(
      { model: { name: 'llama3.1', baseURL: 'http://localhost:11434/v1' } },
      stub.fetchModel,
    )

    expect(result).toEqual({
      status: 'accepted',
      model: 'openai-compatible/llama3.1',
      message:
        'Model "openai-compatible/llama3.1" answered at http://localhost:11434.',
    })
    expect(stub.requests[0]?.headers.authorization).toBeUndefined()
  })
})
