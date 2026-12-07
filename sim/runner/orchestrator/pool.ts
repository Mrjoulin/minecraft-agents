// A bounded work queue: at most `limit` items are processed at once, and nothing new starts once the
// signal is aborted. Items already running are left to finish (they watch the same signal themselves).

/**
 * Runs `worker` over `items` with at most `limit` in flight. Resolves with the items that never started
 * (non-empty only after an abort). The worker reports its own failures as values; if one throws anyway,
 * the other lanes finish first and the first error is rethrown.
 */
export async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
  signal: AbortSignal,
): Promise<readonly T[]> {
  let next = 0
  const lane = async (): Promise<void> => {
    while (!signal.aborted && next < items.length) {
      const item = items[next]
      next += 1
      if (item !== undefined) await worker(item)
    }
  }
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane)
  const settled = await Promise.allSettled(lanes)
  const failure = settled.find((s) => s.status === 'rejected')
  if (failure) throw failure.reason instanceof Error ? failure.reason : new Error(String(failure.reason))
  return items.slice(next)
}
