// LLM gateway: one askJson call for every agent, with live / record / replay / stub modes,
// per-agent models, a spending budget and a shared rate limit (task P3).
import PQueue from 'p-queue'
import type { LlmMode, RecordEvent } from '../contracts/index.js'
import { describeIssues, errorMessage, hasIssues, type Clock } from '../runtime/index.js'
import { createBudget, type Budget } from './budget.js'
import { cassetteKey, openCassette, type Cassette } from './cassette.js'
import { parseJsonReply } from './parse-json.js'
import {
  LlmCancelledError,
  LlmFatalError,
  postChat,
  type Completion,
  type CompletionRequest,
  type CompletionTransport,
} from './transport.js'

const MAX_ATTEMPTS = 3
const REPLY_ERROR_CHARS = 800
const DEFAULT_TEMPERATURE = 0.7
const DEFAULT_MAX_TOKENS = 1200
const RATE_INTERVAL_MS = 60_000

export interface LlmSettings {
  readonly mode: LlmMode
  readonly baseUrl: string
  readonly model: string
  /** Model overrides per agent name, e.g. a stronger model for the commander. */
  readonly agentModels: Readonly<Record<string, string>>
  readonly timeoutMs: number
  readonly apiKey: string | null
  readonly cassette: string
  readonly maxCalls: number | null
  readonly maxTokens: number | null
  readonly ratePerMinute: number
  readonly concurrency: number
  /** Simulated thinking time in stub mode, so agents do not spin faster than with a real model. */
  readonly stubLatencyMs: number
  /** Null until set: the model the commander-model-small ablation slot resolves to. */
  readonly modelSmall: string | null
  /** Null until set: the model the commander-model-strong ablation slot resolves to. */
  readonly modelStrong: string | null
}

export interface AskJsonOptions<T> {
  readonly agent: string
  readonly system: string
  readonly user: string
  /** Validates the parsed reply; a thrown error triggers a retry. */
  readonly parse: (raw: unknown) => T
  readonly temperature?: number
  readonly maxTokens?: number
  /** Cancels the call (and its retries) when the asker no longer needs the reply. */
  readonly signal?: AbortSignal
}

export interface LlmClient {
  askJson<T>(options: AskJsonOptions<T>): Promise<T>
  usage(): { readonly calls: number; readonly tokens: number }
}

/** Scripted replies for stub mode: returns the reply object an agent would get. */
export type StubPolicy = (request: CompletionRequest) => unknown

export interface LlmClientDeps {
  readonly settings: LlmSettings
  readonly record: RecordEvent
  readonly clock: Clock
  readonly fetch?: typeof globalThis.fetch
  readonly stub?: StubPolicy
  /** How live completions are produced; the HTTP chat endpoint when unset (LLM_TRANSPORT=claude-code
   * wiring passes the local CLI transport here). Stub and replay modes never call it. */
  readonly transport?: CompletionTransport
}

type Source = 'live' | 'cassette' | 'stub'

interface Gateway {
  readonly settings: LlmSettings
  readonly clock: Clock
  readonly fetch: typeof globalThis.fetch
  readonly cassette: Cassette | null
  readonly stub: StubPolicy | undefined
  readonly transport: CompletionTransport | null
  readonly queue: PQueue
}

async function complete(
  g: Gateway,
  request: CompletionRequest,
  signal?: AbortSignal,
): Promise<Completion & { source: Source }> {
  const { mode } = g.settings
  if (mode === 'stub') {
    if (!g.stub) throw new LlmFatalError('LLM_MODE=stub needs a stub policy')
    await g.clock.sleep(g.settings.stubLatencyMs)
    signal?.throwIfAborted()
    return { content: JSON.stringify(g.stub(request)), tokens: 0, source: 'stub' }
  }
  const recorded =
    mode === 'replay' || mode === 'replay-or-live' ? g.cassette?.get(cassetteKey(request)) : undefined
  if (recorded !== undefined) return { content: recorded, tokens: 0, source: 'cassette' }
  if (mode === 'replay') throw new LlmFatalError(`No recorded reply for ${request.agent} (LLM_MODE=replay)`)
  const live = await g.queue.add(() =>
    g.transport ? g.transport(request, signal) : postChat(g.settings, g.fetch, request, signal),
  )
  return { ...live, source: 'live' }
}

function createGateway(deps: LlmClientDeps): Gateway {
  const { settings } = deps
  // Live mode records through as well: the tape costs nothing extra and makes the run replayable.
  const usesCassette = settings.mode !== 'stub'
  return {
    settings,
    clock: deps.clock,
    fetch: deps.fetch ?? globalThis.fetch,
    cassette: usesCassette ? openCassette(settings.cassette) : null,
    stub: deps.stub,
    transport: deps.transport ?? null,
    queue: new PQueue({
      concurrency: settings.concurrency,
      intervalCap: settings.ratePerMinute,
      interval: RATE_INTERVAL_MS,
    }),
  }
}

/** The request to send plus the key a retried request must also be recorded under (see attempt). */
interface AttemptCall {
  readonly request: CompletionRequest
  readonly originalKey: string | null
}

/**
 * Validates a reply. A schema error is rewritten to name each field, the value the model gave and what
 * was expected, because that text goes back to the model as its retry feedback.
 */
function parseReply<T>(options: AskJsonOptions<T>, raw: unknown): T {
  try {
    return options.parse(raw)
  } catch (err) {
    if (hasIssues(err)) throw new Error(`Invalid reply:\n${describeIssues(err, raw)}`, { cause: err })
    throw err
  }
}

async function attempt<T>(
  g: Gateway,
  budget: Budget,
  call: AttemptCall,
  options: AskJsonOptions<T>,
): Promise<{ parsed: T; ms: number; tokens: number | null; source: Source }> {
  const { request, originalKey } = call
  budget.check()
  const started = g.clock.now()
  const { content, tokens, source } = await complete(g, request, options.signal)
  if (source === 'live') budget.spend(tokens)
  const parsed = parseReply(options, parseJsonReply(content))
  if (source === 'live' && g.cassette) {
    g.cassette.put(cassetteKey(request), content)
    // A retried request carries appended feedback, so its key is not what a replay run asks with;
    // record the accepted reply under the agent's original key as well, keeping the tape replayable.
    if (originalKey !== null) g.cassette.put(originalKey, content)
  }
  return { parsed, ms: g.clock.now() - started, tokens, source }
}

export function createLlmClient(deps: LlmClientDeps): LlmClient {
  const gateway = createGateway(deps)
  const budget = createBudget(deps.settings)
  const { record } = deps

  async function askJson<T>(options: AskJsonOptions<T>): Promise<T> {
    const base: CompletionRequest = {
      agent: options.agent,
      model: deps.settings.agentModels[options.agent] ?? deps.settings.model,
      system: options.system,
      user: options.user,
      temperature: options.temperature ?? DEFAULT_TEMPERATURE,
      maxTokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    }
    let lastError = ''
    for (let n = 1; n <= MAX_ATTEMPTS; n++) {
      // A reply that failed validation is retried with the schema complaint appended, so the model
      // can correct itself; the accepted reply is recorded under the original key too (see attempt).
      const request: CompletionRequest =
        lastError === ''
          ? base
          : {
              ...base,
              user: `${base.user}\nYour last reply was rejected: ${lastError.slice(0, REPLY_ERROR_CHARS)}. Correct it and reply with valid JSON only.`,
            }
      try {
        const call: AttemptCall = { request, originalKey: request === base ? null : cassetteKey(base) }
        const r = await attempt(gateway, budget, call, options)
        record('llm', {
          agent: options.agent,
          model: request.model,
          mode: r.source,
          ms: r.ms,
          tokens: r.tokens,
        })
        return r.parsed
      } catch (err) {
        // A cancelled call is not a failure to retry: the asker no longer needs the reply.
        if (options.signal?.aborted) throw new LlmCancelledError(options.agent)
        lastError = errorMessage(err)
        record('error', { agent: options.agent, where: 'llm', attempt: n, message: lastError })
        if (err instanceof LlmFatalError) throw err
      }
    }
    throw new Error(`LLM failed for ${options.agent} after ${MAX_ATTEMPTS} attempts: ${lastError}`)
  }

  return Object.freeze({ askJson, usage: () => budget.used() })
}
