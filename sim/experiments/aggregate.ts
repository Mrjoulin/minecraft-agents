// Turns per-run outcomes into one summary row per condition (E4): success rates with their 95 %
// Wilson intervals, median milestone time, deaths, revisions and LLM cost (docs/dragon/01 §1.5).
import type { Condition } from './conditions.js'
import type { ExperimentResult, RunOutcome } from './runner.js'
import { median, wilsonInterval } from './stats.js'

export interface ConditionSummary {
  readonly condition: Condition
  readonly runs: number
  readonly assisted: number
  /** Success share in percent, assisted runs excluded. */
  readonly success: number
  /** 95 % Wilson interval around the success share, in percent. */
  readonly ci: readonly [number, number]
  /** Median in-game minutes to the dead dragon over the successful runs. */
  readonly medianGameMin: number
  readonly deathsPerRun: number
  readonly revisionsPerRun: number
  readonly tokensPerRun: number
}

const MEAN = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length

const percent = (share: number): number => Math.round(1000 * share) / 10

export function aggregateCondition(condition: Condition, runs: readonly RunOutcome[]): ConditionSummary {
  const ok = runs.filter((r) => r.ok)
  const [lo, hi] = wilsonInterval(ok.length, runs.length)
  return {
    condition,
    runs: runs.length,
    assisted: runs.filter((r) => r.assisted).length,
    success: percent(runs.length === 0 ? 0 : ok.length / runs.length),
    ci: [percent(lo), percent(hi)],
    medianGameMin: Math.round(median([...ok.map((r) => r.gameMs)]) / 60_000),
    deathsPerRun: Math.round(10 * MEAN([...runs.map((r) => r.deaths)])) / 10,
    revisionsPerRun: Math.round(10 * MEAN([...runs.map((r) => r.revisions)])) / 10,
    tokensPerRun: Math.round(MEAN([...runs.map((r) => r.llmTokens)])),
  }
}

export function aggregateExperiment(results: readonly ExperimentResult[]): readonly ConditionSummary[] {
  return results.map((cell) => aggregateCondition(cell.condition, cell.runs))
}
