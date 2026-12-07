// Pure helpers for the bounded per-agent queues (inboxes and courier pouches). Queues are never mutated.
export const DEFAULT_INBOX_LIMIT = 32
export const DEFAULT_POUCH_LIMIT = 8

/** Appends `item`; when the queue is full the oldest entry falls out and is returned. */
export function pushBounded<T>(
  queue: readonly T[],
  item: T,
  limit: number,
): { readonly queue: readonly T[]; readonly dropped: T | null } {
  const next = [...queue, item]
  const overflow = next.length - limit
  return overflow > 0
    ? { queue: next.slice(overflow), dropped: next[0] ?? null }
    : { queue: next, dropped: null }
}
