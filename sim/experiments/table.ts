// Renders the ablation results table (E4, docs/dragon/01 §1.5): one row per condition, every
// cell backed by the run outcomes; generated, never written by hand.
import type { ConditionSummary } from './aggregate.js'

const fmt = (value: number): string => String(Math.round(value * 10) / 10)

const ci = (interval: readonly [number, number]): string =>
  `${Math.round(interval[0])}–${Math.round(interval[1])} %`

/** Markdown results table: success rates with 95 % Wilson intervals per condition. */
export function renderExperimentTable(summaries: readonly ConditionSummary[]): string {
  const head =
    `## Ablations\n\n` +
    `success rate with the 95 % Wilson interval; a variant only counts as better when the intervals separate\n\n` +
    `| condition | runs | assisted | success | 95 % CI | median game min | deaths/run | revisions/run | tokens/run |\n` +
    `| --------- | ---: | -------: | ------: | ------- | --------------: | ---------: | ------------: | ---------: |\n`
  const rows = summaries.map((s) => {
    const cells = [
      s.condition.id,
      s.runs,
      s.assisted,
      `${fmt(s.success)} %`,
      ci(s.ci),
      fmt(s.medianGameMin),
      fmt(s.deathsPerRun),
      fmt(s.revisionsPerRun),
      s.tokensPerRun,
    ]
    return `| ${cells.join(' | ')} |`
  })
  return head + rows.join('\n')
}
