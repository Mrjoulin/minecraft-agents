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

/**
 * Any way to produce a live completion. `postChat` is the HTTP one; `createClaudeCodeTransport`
 * (claude-code.ts) drives a local headless Claude Code CLI instead.
 */
export type CompletionTransport = (request: CompletionRequest, signal?: AbortSignal) => Promise<Completion>

export interface HttpSettings {
  readonly baseUrl: string
  readonly timeoutMs: number
  readonly apiKey: string | null
}

/** Errors that a retry cannot fix (missing key, exhausted budget, missing recording). */
export class LlmFatalError extends Error {
  override readonly name = 'LlmFatalError'
}

/** Thrown when the caller's signal cancels the call: the asker no longer needs the reply. */
export class LlmCancelledError extends Error {
  override readonly name = 'LlmCancelledError'
  constructor(agent: string) {
    super(`LLM call for ${agent} was cancelled`)
  }
}

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })).min(1),
  usage: z.object({ total_tokens: z.number() }).partial().nullish(),
})

export async function postChat(
  settings: HttpSettings,
  fetch: typeof globalThis.fetch,
  request: CompletionRequest,
  signal?: AbortSignal,
): Promise<Completion> {
  if (!settings.apiKey)
    throw new LlmFatalError('Missing required env var OPENCODE_API_KEY (see .env.example)')
  const timeout = AbortSignal.timeout(settings.timeoutMs)
  const res = await fetch(`${settings.baseUrl}/chat/completions`, {
    method: 'POST',
    // The caller can cancel a call that is no longer needed (an agent woken by an urgent event);
    // the request dies with it instead of running to its timeout.
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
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
