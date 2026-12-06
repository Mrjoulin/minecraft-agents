// The HTTP call to an OpenAI-compatible chat endpoint, isolated from modes, retries and budgets.
import { z } from 'zod'
import { parseJsonBody } from './parse-json.js'

const ERROR_SNIPPET_CHARS = 300

/** One request as the gateway sees it, before it is turned into chat messages. */
export interface CompletionRequest {
  readonly agent: string
  readonly model: string
  readonly system: string
  readonly user: string
  readonly temperature: number
  readonly maxTokens: number
}

export interface Completion {
  readonly content: string
  readonly tokens: number | null
}

export interface HttpSettings {
  readonly baseUrl: string
  readonly timeoutMs: number
  readonly apiKey: string | null
}

/** Errors that a retry cannot fix (missing key, exhausted budget, missing recording). */
export class LlmFatalError extends Error {
  override readonly name = 'LlmFatalError'
}

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })).min(1),
  usage: z.object({ total_tokens: z.number() }).partial().nullish(),
})

export async function postChat(
  settings: HttpSettings,
  fetch: typeof globalThis.fetch,
  request: CompletionRequest,
): Promise<Completion> {
  if (!settings.apiKey)
    throw new LlmFatalError('Missing required env var OPENCODE_API_KEY (see .env.example)')
  const res = await fetch(`${settings.baseUrl}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(settings.timeoutMs),
    headers: {
      Authorization: `Bearer ${settings.apiKey}`,
      'Content-Type': 'application/json',
      'User-Agent': 'minecraft-mas/0.1',
      'x-opencode-session': `mas-${request.agent}`,
    },
    body: JSON.stringify({
      model: request.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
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
