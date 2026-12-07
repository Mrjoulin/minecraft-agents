// Stall watchdog: no measured progress on any milestone for 15 game minutes forces a strategy
// review (docs/dragon/03-planning-and-status.md §3.6). It names the silence, never the fix.
export const STALL_LIMIT_GAME_MS = 15 * 60 * 1000

/** One measured step towards a milestone, at game time `at` (ms since the run started). */
export interface ProgressMark {
  readonly milestone: string
  readonly at: number
}

export interface StallReport {
  readonly stalled: boolean
  /** Game time since the last measured progress on any milestone. */
  readonly quietForMs: number
  readonly lastProgressAt: number | null
}

/** True when no milestone has seen measured progress for `limit` game ms. */
export function stallWatchdog(
  progress: readonly ProgressMark[],
  nowGameMs: number,
  limit: number = STALL_LIMIT_GAME_MS,
): StallReport {
  const last = progress.reduce<number | null>((max, m) => (max === null || m.at > max ? m.at : max), null)
  const quietForMs = last === null ? nowGameMs : nowGameMs - last
  return { stalled: quietForMs >= limit, quietForMs, lastProgressAt: last }
}

/** Active milestone ids with no measured progress within `limit` game ms. */
export function stalledMilestones(
  progress: readonly ProgressMark[],
  activeMilestones: readonly string[],
  nowGameMs: number,
  limit: number = STALL_LIMIT_GAME_MS,
): readonly string[] {
  const lastAt = new Map<string, number>()
  for (const m of progress) {
    const known = lastAt.get(m.milestone)
    if (known === undefined || m.at > known) lastAt.set(m.milestone, m.at)
  }
  return activeMilestones.filter((id) => {
    const last = lastAt.get(id)
    return last === undefined ? nowGameMs >= limit : nowGameMs - last >= limit
  })
}
