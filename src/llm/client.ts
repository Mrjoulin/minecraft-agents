// OpenAI-compatible chat client that returns parsed and validated JSON objects.
import { z } from 'zod'
import type { RecordEvent } from '../contracts/index.js'
import { errorMessage, type Clock } from '../runtime/index.js'
import { parseJsonBody, parseJsonReply } from './parse-json.js'

const MAX_ATTEMPTS = 3
const ERROR_SNIPPET_CHARS = 300
const DEFAULT_TEMPERATURE = 0.7
const DEFAULT_MAX_TOKENS = 1200

export interface LlmSettings {
  readonly baseUrl: string
  readonly model: string
  readonly timeoutMs: number
  readonly apiKey: string | null
}

export interface AskJsonOptions<T> {
  readonly agent: string
  readonly system: string
  readonly user: string
  /** Validates the parsed reply; a thrown error triggers a retry. */
  readonly parse: (raw: unknown) => T
  readonly temperature?: number
  readonly maxTokens?: number
}

export interface LlmClient {
  askJson<T>(options: AskJsonOptions<T>): Promise<T>
}

export interface LlmClientDeps {
  readonly settings: LlmSettings
  readonly record: RecordEvent
  readonly clock: Clock
  readonly fetch?: typeof globalThis.fetch
}

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })).min(1),
  usage: z.object({ total_tokens: z.number() }).partial().nullish(),
})

interface ChatRequest {
  readonly messages: readonly { role: 'system' | 'user'; content: string }[]
  readonly sessionId: string
  readonly temperature: number
  readonly maxTokens: number
}

async function postChat(
  settings: LlmSettings,
  fetch: typeof globalThis.fetch,
  request: ChatRequest,
): Promise<{ content: string; tokens: number | null }> {
  if (!settings.apiKey) throw new Error('Missing required env var OPENCODE_API_KEY (see .env.example)')
  const res = await fetch(`${settings.baseUrl}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(settings.timeoutMs),
    headers: {
      Authorization: `Bearer ${settings.apiKey}`,
      'Content-Type': 'application/json',
      'User-Agent': 'minecraft-mas/0.1',
      'x-opencode-session': request.sessionId,
    },
    body: JSON.stringify({
      model: settings.model,
      messages: request.messages,
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      response_format: { type: 'json_object' },
    }),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, ERROR_SNIPPET_CHARS)}`)
  const payload = CompletionSchema.safeParse(parseJsonBody(text))
  const content = payload.success ? payload.data.choices[0]?.message.content : null
  if (!payload.success || !content) throw new Error('LLM returned empty content')
  return { content, tokens: payload.data.usage?.total_tokens ?? null }
}

export function createLlmClient({
  settings,
  record,
  clock,
  fetch = globalThis.fetch,
}: LlmClientDeps): LlmClient {
  async function askJson<T>(options: AskJsonOptions<T>): Promise<T> {
    const request: ChatRequest = {
      messages: [
        { role: 'system', content: options.system },
        { role: 'user', content: options.user },
      ],
      sessionId: `mas-${options.agent}`,
      temperature: options.temperature ?? DEFAULT_TEMPERATURE,
      maxTokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    }
    let lastError = ''
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const started = clock.now()
      try {
        const { content, tokens } = await postChat(settings, fetch, request)
        const parsed = options.parse(parseJsonReply(content))
        record('llm', { agent: options.agent, ms: clock.now() - started, tokens })
        return parsed
      } catch (err) {
        lastError = errorMessage(err)
        record('error', { agent: options.agent, where: 'llm', attempt, message: lastError })
      }
    }
    throw new Error(`LLM failed for ${options.agent} after ${MAX_ATTEMPTS} attempts: ${lastError}`)
  }

  return Object.freeze({ askJson })
}
