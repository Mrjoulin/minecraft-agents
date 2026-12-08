// Death causes the bodies saw, waiting for the runner's measuring loop to attach them to the `death` events it
// records from the scoreboard (issue #126). First in, first out per agent.

export interface DeathLedger {
  /** A body saw its agent die of `cause`. */
  note(agent: string, cause: string): void
  /** The oldest cause not yet taken for `agent`; null if no body reported one. */
  take(agent: string): string | null
}

export function createDeathLedger(): DeathLedger {
  const waiting = new Map<string, readonly string[]>()
  return {
    note(agent, cause) {
      waiting.set(agent, [...(waiting.get(agent) ?? []), cause])
    },
    take(agent) {
      const [first, ...rest] = waiting.get(agent) ?? []
      waiting.set(agent, rest)
      return first ?? null
    },
  }
}
