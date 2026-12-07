// Aggregates chain results into the nightly per-milestone success table (E3). Assisted stages
// never count as success (docs/dragon/05 §5.5.5): the rate is reached-without-assist / attempts.
import type { ChainResult } from './chain.js'

export interface MilestoneRow {
  readonly id: string
  readonly title: string
  readonly attempts: number
  readonly reached: number
  readonly assisted: number
}

export interface ChainSummary {
  readonly chains: number
  /** Chains that got through every stage, Game Master assists included. */
  readonly completed: number
  /** Chains that completed with no assist at all (true L2/L3 successes). */
  readonly full: number
  readonly rows: readonly MilestoneRow[]
}

/** Per-milestone totals over every chain result, stages in first-seen order. */
export function aggregateChains(results: readonly ChainResult[]): ChainSummary {
  const rows = new Map<string, { title: string; attempts: number; reached: number; assisted: number }>()
  for (const result of results)
    for (const stage of result.stages) {
      const row = rows.get(stage.id) ?? { title: stage.title, attempts: 0, reached: 0, assisted: 0 }
      row.attempts += 1
      if (stage.ok && !stage.assisted) row.reached += 1
      if (stage.assisted) row.assisted += 1
      rows.set(stage.id, row)
    }
  return {
    chains: results.length,
    completed: results.filter((r) => r.ok).length,
    full: results.filter((r) => r.full).length,
    rows: [...rows.entries()].map(([id, row]) => ({ id, ...row })),
  }
}

const rate = (row: MilestoneRow): string =>
  row.attempts === 0 ? '—' : `${Math.round((100 * row.reached) / row.attempts)}%`

/** Markdown table for the nightly report; rendered by the chain entry, never written by hand. */
export function renderChainSummary(summary: ChainSummary): string {
  const head =
    `## Chained runs: per-milestone success\n\n` +
    `chains: ${summary.chains} attempted, ${summary.completed} completed, ${summary.full} full (no assists)\n\n` +
    `| stage | title | attempts | reached | assisted | success |\n` +
    `| ----- | ----- | -------: | ------: | -------: | ------: |\n`
  const lines = summary.rows.map(
    (row) =>
      `| ${row.id} | ${row.title} | ${row.attempts} | ${row.reached} | ${row.assisted} | ${rate(row)} |`,
  )
  return head + lines.join('\n')
}
