// Groups run metrics into cells (by variant, scenario or both) and summarises each: success rate with its
// 95 % Wilson interval, medians over runs, and a flag for cells with too few runs (docs/dragon/06 §6.7).
import { median, wilsonInterval } from '../experiments/index.js'
import type { Maybe, RunMetrics } from './types.js'

export const GROUP_BYS = [
  'variant',
  'scenario',
  'variant+scenario',
  'world',
  'variant+world',
  'scenario+world',
  'variant+scenario+world',
] as const
export type GroupBy = (typeof GROUP_BYS)[number]

/** Ten runs per cell is the minimum for a rate to mean anything (docs/dragon/06 §6.7). */
export const MIN_RUNS_PER_CELL = 10

interface MilestoneCell {
  readonly id: string
  readonly reached: number
  readonly medianMin: number
}

export interface CellSummary {
  readonly key: string
  /** Finished runs (with a result.json); the denominator of every rate. */
  readonly runs: number
  /** Runs found without a result.json (unfinished or crashed); not counted in `runs`. */
  readonly partial: number
  readonly passed: number
  /** Passed with no Game Master assist: the successes. */
  readonly success: number
  readonly assisted: number
  /** Runs that ended `error` or `cancelled`: infrastructure or harness trouble, counted as failures. */
  readonly errors: number
  readonly rate: number
  readonly ci: readonly [number, number]
  readonly tooFew: boolean
  /** Median game minutes to the exit condition, over successful runs. */
  readonly medianGameMin: Maybe
  readonly milestones: readonly MilestoneCell[]
  readonly idleShare: Maybe
  readonly parallelism: Maybe
  readonly deathsPerRun: Maybe
  readonly recoveryMin: Maybe
  readonly callsPerAgentHour: Maybe
  readonly tokensPerAgentHour: Maybe
  readonly p95Ms: Maybe
  readonly revisionsPerGameHour: Maybe
  readonly milestonesDone: Maybe
  readonly tasksDone: Maybe
  readonly tasksAbandonedPerRun: Maybe
  readonly reportAccuracy: Maybe
  /** Runs with a persona reveal over all runs, and the median guess shares over the revealed ones. */
  readonly revealed: number
  readonly revealTrait: Maybe
  readonly revealMotive: Maybe
}

const present = (values: readonly Maybe[]): readonly number[] => values.flatMap((v) => v ?? [])

/** Median of the values that exist; null when none do. */
function medianOf(values: readonly Maybe[]): Maybe {
  const have = present(values)
  return have.length === 0 ? null : median(have)
}

function meanOf(values: readonly Maybe[]): Maybe {
  const have = present(values)
  return have.length === 0 ? null : have.reduce((a, b) => a + b, 0) / have.length
}

/** The run's variant, scenario and world, in that order, for the parts `by` names (`variant+world`). */
function groupKey(run: RunMetrics, by: GroupBy): string {
  const parts = by.split('+')
  const picked = [
    parts.includes('variant') ? run.variant : null,
    parts.includes('scenario') ? run.scenario : null,
    parts.includes('world') ? run.world : null,
  ]
  return picked.filter((part) => part !== null).join(' / ')
}

function milestoneCells(runs: readonly RunMetrics[]): readonly MilestoneCell[] {
  const times = new Map<string, number[]>()
  for (const run of runs)
    for (const m of run.milestones) times.set(m.id, [...(times.get(m.id) ?? []), m.gameMin])
  return [...times].map(([id, mins]) => ({ id, reached: mins.length, medianMin: median(mins) }))
}

function summariseCell(key: string, runs: readonly RunMetrics[], partial: number): CellSummary {
  const successes = runs.filter((r) => r.success)
  const [lo, hi] = wilsonInterval(successes.length, runs.length)
  const field = <T>(pick: (r: RunMetrics) => T): readonly T[] => runs.map(pick)
  return {
    key,
    runs: runs.length,
    partial,
    passed: runs.filter((r) => r.status === 'passed').length,
    success: successes.length,
    assisted: runs.filter((r) => r.assisted).length,
    errors: runs.filter((r) => r.status === 'error' || r.status === 'cancelled').length,
    rate: runs.length === 0 ? 0 : successes.length / runs.length,
    ci: [lo, hi],
    tooFew: runs.length < MIN_RUNS_PER_CELL,
    medianGameMin: medianOf(successes.map((r) => r.gameMin)),
    milestones: milestoneCells(runs),
    idleShare: medianOf(field((r) => r.idleShare)),
    parallelism: medianOf(field((r) => r.parallelism)),
    deathsPerRun: meanOf(field((r) => r.deaths)),
    recoveryMin: medianOf(field((r) => r.recoveryMin)),
    callsPerAgentHour: medianOf(field((r) => r.llm.callsPerAgentHour)),
    tokensPerAgentHour: medianOf(field((r) => r.llm.tokensPerAgentHour)),
    p95Ms: medianOf(field((r) => r.llm.p95Ms)),
    revisionsPerGameHour: medianOf(field((r) => r.revisionsPerGameHour)),
    milestonesDone: medianOf(field((r) => r.planQuality.milestonesDone)),
    tasksDone: medianOf(field((r) => r.planQuality.tasksDone)),
    tasksAbandonedPerRun: meanOf(field((r) => r.planQuality.tasksAbandoned)),
    reportAccuracy: medianOf(field((r) => r.reportAccuracy)),
    revealed: runs.filter((r) => r.reveal.workers > 0).length,
    revealTrait: medianOf(field((r) => r.reveal.traitShare)),
    revealMotive: medianOf(field((r) => r.reveal.motiveShare)),
  }
}

/** One summary per cell, in first-seen order. `unfinished` are runs with no result; they count as partial. */
export function aggregate(
  finished: readonly RunMetrics[],
  unfinished: readonly RunMetrics[],
  by: GroupBy,
): readonly CellSummary[] {
  const keys = [...new Set([...finished, ...unfinished].map((r) => groupKey(r, by)))].sort()
  return keys.map((key) =>
    summariseCell(
      key,
      finished.filter((r) => groupKey(r, by) === key),
      unfinished.filter((r) => groupKey(r, by) === key).length,
    ),
  )
}
