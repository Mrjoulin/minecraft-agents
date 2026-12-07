// Idle share (docs/dragon/01-goal-and-game-plan.md §1.5): the share of time an agent has no running
// skill and no pending LLM call. Computed from the run log alone, so reports (E2) can reuse it.
import type { RunEvent } from '../../contracts/index.js'

type Interval = readonly [number, number]

function agentOf(event: RunEvent): string | null {
  const agent = (event as Record<string, unknown>)['agent']
  return typeof agent === 'string' ? agent : null
}

/** Busy intervals of `agent`: each skill from `skill.start` to its `skill.end`, each LLM call over its `ms`. */
function busyIntervals(events: readonly RunEvent[], agent: string): Interval[] {
  const intervals: Interval[] = []
  let started: number | null = null
  for (const event of events) {
    if (agentOf(event) !== agent) continue
    if (event.kind === 'skill.start') started ??= event.t
    if (event.kind === 'skill.end' && started !== null) {
      intervals.push([started, event.t])
      started = null
    }
    const ms = (event as Record<string, unknown>)['ms']
    if (event.kind === 'llm' && typeof ms === 'number') intervals.push([event.t - ms, event.t])
  }
  return intervals
}

/** Total length of the union of intervals, clipped to [from, to]. */
function coveredTime(intervals: readonly Interval[], from: number, to: number): number {
  const clipped = intervals
    .map(([a, b]): Interval => [Math.max(a, from), Math.min(b, to)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0])
  let total = 0
  let end = from
  for (const [a, b] of clipped) {
    if (b <= end) continue
    total += b - Math.max(a, end)
    end = b
  }
  return total
}

/** Share of [from, to] in which `agent` was neither running a skill nor waiting for its LLM (0..1). */
export function idleShare(events: readonly RunEvent[], agent: string, from: number, to: number): number {
  if (to <= from) return 0
  return 1 - coveredTime(busyIntervals(events, agent), from, to) / (to - from)
}
