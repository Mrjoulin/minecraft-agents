// Small statistics for run batches (E4). Every claim about a variant is a rate over many runs
// with its interval, never a single run (docs/dragon/06 §6.7).

const Z_95 = 1.959963984540054

/** Wilson score interval for a success rate; [lo, hi] as shares in [0, 1]. */
export function wilsonInterval(successes: number, n: number): readonly [number, number] {
  if (n === 0) return [0, 1]
  const p = successes / n
  const z2 = Z_95 * Z_95
  const center = (p + z2 / (2 * n)) / (1 + z2 / n)
  const half = (Z_95 / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))
  return [Math.max(0, center - half), Math.min(1, center + half)]
}

/** Median of the values; 0 for an empty list (callers only render it for non-empty cells). */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const upper = sorted[mid] ?? 0
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? 0) + upper) / 2
}
