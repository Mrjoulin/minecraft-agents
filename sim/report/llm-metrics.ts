// LLM calls, tokens and p95 latency from `llm` events (docs/dragon/01 §1.5). The log carries tokens, not
// money, so cost is reported in tokens.
import type { RunEvent } from '../../src/contracts/index.js'
import { asNumber, asString } from './fields.js'
import type { LlmMetrics, Maybe } from './types.js'

/** Nearest-rank percentile (p in 0..1) of the values; null for an empty list. */
function percentile(values: readonly number[], p: number): Maybe {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(1, Math.ceil(p * sorted.length))
  return sorted[rank - 1] ?? null
}

const P95 = 0.95

/** Per-run LLM metrics; `hours` is the run's game hours (null: per-hour rates are not available). */
export function llmMetrics(events: readonly RunEvent[], hours: Maybe): LlmMetrics {
  const calls = events.filter((e) => e.kind === 'llm')
  const latencies = calls.flatMap((e) => asNumber(e.ms) ?? [])
  const tokens = calls.reduce((sum, e) => sum + (asNumber(e.tokens) ?? 0), 0)
  const agents = new Set(calls.flatMap((e) => asString(e.agent) ?? [])).size
  const perAgentHour = (value: number): Maybe =>
    hours === null || agents === 0 ? null : value / agents / hours
  return {
    calls: calls.length,
    tokens,
    agents,
    p95Ms: percentile(latencies, P95),
    callsPerAgentHour: perAgentHour(calls.length),
    tokensPerAgentHour: perAgentHour(tokens),
  }
}
