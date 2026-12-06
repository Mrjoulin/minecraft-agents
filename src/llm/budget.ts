import { LlmFatalError } from './transport.js'

export interface BudgetLimits {
  /** Null means unlimited. */
  readonly maxCalls: number | null
  readonly maxTokens: number | null
}

export interface Budget {
  /** Throws when another call would exceed a limit. */
  check(): void
  spend(tokens: number | null): void
  used(): { readonly calls: number; readonly tokens: number }
}

/** Per-client spending limits; stops a runaway loop from turning into a large bill. */
export function createBudget({ maxCalls, maxTokens }: BudgetLimits): Budget {
  let calls = 0
  let tokens = 0
  return {
    check() {
      if (maxCalls !== null && calls >= maxCalls)
        throw new LlmFatalError(`LLM call budget of ${maxCalls} spent`)
      if (maxTokens !== null && tokens >= maxTokens)
        throw new LlmFatalError(`LLM token budget of ${maxTokens} spent`)
    },
    spend(used) {
      calls += 1
      tokens += used ?? 0
    },
    used: () => ({ calls, tokens }),
  }
}
