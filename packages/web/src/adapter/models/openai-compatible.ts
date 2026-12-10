import type { ClientLLM } from '@browserbasehq/stagehand'
import { z } from 'zod'
import { modelHttpError, postModelRequest } from './model-http'

type GenerateParams = Parameters<ClientLLM['generate']>[0]
type GenerateResult = Awaited<ReturnType<ClientLLM['generate']>>
type MessageBlock = Exclude<
  GenerateParams['messages'][number]['content'],
  readonly unknown[]
>
type ResultBlock = Extract<
  GenerateResult['content'],
  readonly unknown[]
>[number]

/** Upper bound for one model request; Stagehand's own timeouts are shorter. */
const modelRequestTimeoutMs = 120_000

export interface OpenAICompatibleModel {
  /** Model id the endpoint expects, for example `llama3.1` or `openai/gpt-4o`. */
  name: string
  /** API root that serves `/chat/completions`, for example `http://localhost:11434/v1`. */
  baseURL: string
  apiKey?: string
}

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ChatContentPart[] }
  | {
      role: 'assistant'
      content: string | null
      tool_calls?: {
        id: string
        type: 'function'
        function: { name: string; arguments: string }
      }[]
    }
  | { role: 'tool'; tool_call_id: string; content: string }

const chatCompletionSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                function: z.object({
                  name: z.string(),
                  arguments: z.string().nullish(),
                }),
              }),
            )
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
      total_tokens: z.number().int().nonnegative().optional(),
    })
    .nullish(),
})

/** The `/chat/completions` URL under an API root. */
export function chatCompletionsUrl(baseURL: string): string {
  return `${baseURL.replace(/\/+$/, '')}/chat/completions`
}

function blocks(content: GenerateParams['messages'][number]['content']) {
  return Array.isArray(content) ? content : [content]
}

function textOf(parts: readonly MessageBlock[]): string {
  return parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
}

function imagePart(part: MessageBlock): ChatContentPart[] {
  return part.type === 'image'
    ? [
        {
          type: 'image_url',
          image_url: { url: `data:${part.mimeType};base64,${part.data}` },
        },
      ]
    : []
}

function userContent(parts: readonly MessageBlock[]): ChatContentPart[] {
  return parts.flatMap((part): ChatContentPart[] =>
    part.type === 'text'
      ? [{ type: 'text', text: part.text }]
      : imagePart(part),
  )
}

function toolResultMessages(parts: readonly MessageBlock[]): ChatMessage[] {
  const messages: ChatMessage[] = []
  const images: ChatContentPart[] = []
  for (const part of parts) {
    if (part.type !== 'tool_result') continue
    const text =
      textOf(part.content) ||
      (part.structuredContent ? JSON.stringify(part.structuredContent) : '')
    messages.push({
      role: 'tool',
      tool_call_id: part.toolUseId,
      content: part.isError ? `Error: ${text}` : text,
    })
    images.push(...part.content.flatMap(imagePart))
  }
  // Tool messages carry text only; their images follow as a user message.
  if (images.length > 0) messages.push({ role: 'user', content: images })
  return messages
}

function chatMessages(params: GenerateParams): ChatMessage[] {
  const messages: ChatMessage[] = []
  if (params.systemPrompt) {
    messages.push({ role: 'system', content: params.systemPrompt })
  }
  for (const message of params.messages) {
    const parts = blocks(message.content)
    if (message.role === 'assistant') {
      const toolCalls = parts.flatMap((part) =>
        part.type === 'tool_use'
          ? [
              {
                id: part.id,
                type: 'function' as const,
                function: {
                  name: part.name,
                  arguments: JSON.stringify(part.input),
                },
              },
            ]
          : [],
      )
      messages.push({
        role: 'assistant',
        content: textOf(parts) || null,
        tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
      })
      continue
    }
    messages.push(...toolResultMessages(parts))
    const content = userContent(parts)
    if (content.length > 0) messages.push({ role: 'user', content })
  }
  return messages
}

/** The request body; fields left undefined are dropped from the JSON. */
function requestBody(model: string, params: GenerateParams) {
  const toolParams =
    'tools' in params && params.tools?.length ? params : undefined
  const tools = toolParams?.tools?.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description ?? tool.title ?? tool.name,
      parameters: tool.inputSchema,
    },
  }))
  const format = params.responseFormat
  return {
    model,
    messages: chatMessages(params),
    temperature: params.temperature,
    stop: params.stopSequences?.length ? params.stopSequences : undefined,
    tools,
    tool_choice: toolParams?.toolChoice?.mode,
    response_format:
      format?.type === 'json_schema'
        ? {
            type: 'json_schema' as const,
            json_schema: {
              name: format.name,
              description: format.description,
              schema: format.schema,
            },
          }
        : undefined,
  }
}

function toolInput(
  argumentsText: string | null | undefined,
): Record<string, z.core.util.JSONType> {
  if (!argumentsText) return {}
  const parsed = z
    .record(z.string(), z.json())
    .safeParse(JSON.parse(argumentsText))
  if (!parsed.success) {
    throw new Error('The model returned tool arguments that are not an object')
  }
  return parsed.data
}

function generateResult(
  response: z.infer<typeof chatCompletionSchema>,
  params: GenerateParams,
): GenerateResult {
  const choice = response.choices[0]
  if (!choice) throw new Error('The model returned no choices')
  const text = choice.message.content ?? ''
  const content: ResultBlock[] = []
  if (text) content.push({ type: 'text', text })
  for (const call of choice.message.tool_calls ?? []) {
    content.push({
      type: 'tool_use',
      id: call.id,
      name: call.function.name,
      input: toolInput(call.function.arguments),
    })
  }
  if (content.length === 0) content.push({ type: 'text', text: '' })
  const base = {
    role: 'assistant' as const,
    content,
    stopReason: choice.finish_reason ?? undefined,
    usage: response.usage
      ? {
          inputTokens: response.usage.prompt_tokens,
          outputTokens: response.usage.completion_tokens,
          totalTokens:
            response.usage.total_tokens ??
            response.usage.prompt_tokens + response.usage.completion_tokens,
        }
      : undefined,
  }
  if (params.responseFormat?.type !== 'json_schema') {
    return { ...base, outputFormat: 'text' }
  }
  let structuredContent: z.core.util.JSONType
  try {
    structuredContent = z.json().parse(JSON.parse(text))
  } catch {
    throw new Error(
      'The model did not return valid JSON for a structured request',
    )
  }
  return { ...base, outputFormat: 'json_schema', structuredContent }
}

/**
 * A Stagehand client model that sends each request to an OpenAI-compatible
 * `/chat/completions` endpoint (Ollama, OpenRouter, LiteLLM, a gateway).
 * The key goes only into the Authorization header of that request.
 */
export function openAICompatibleClient(
  model: OpenAICompatibleModel,
  fetchModel: typeof fetch = fetch,
): ClientLLM {
  return {
    async generate(params) {
      const response = await postModelRequest(
        fetchModel,
        {
          url: chatCompletionsUrl(model.baseURL),
          headers: model.apiKey
            ? { authorization: `Bearer ${model.apiKey}` }
            : {},
          body: requestBody(model.name, params),
          timeoutMs: modelRequestTimeoutMs,
        },
        model.apiKey,
      )
      if (!response.ok) throw modelHttpError(response, model.baseURL)
      return generateResult(chatCompletionSchema.parse(response.json), params)
    },
  }
}
