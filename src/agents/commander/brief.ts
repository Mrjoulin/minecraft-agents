// Pure helpers for briefings and believed progress: the rendezvous route, the criterion wording
// workers hear, and the audit-based believed-done check (never measured progress).
import type { Criterion, MissionPacket, Strategy, Task } from '../../contracts/index.js'
import { distance, type Position } from '../../runtime/index.js'

/** Nearest-neighbor route over at most a handful of meeting stops (the small TSP of §2.4). */
export function rendezvousRoute(
  from: Position,
  stops: readonly { readonly name: string; readonly pos: Position }[],
): readonly string[] {
  const rest = [...stops]
  const order: string[] = []
  let here = from
  while (rest.length > 0) {
    let best = 0
    rest.forEach((stop, i) => {
      const bestStop = rest[best]
      if (bestStop && distance(stop.pos, here) < distance(bestStop.pos, here)) best = i
    })
    const next = rest.splice(best, 1)[0]
    if (!next) break
    order.push(next.name)
    here = next.pos
  }
  return order
}

const holder = (who: { readonly agent: string } | 'each_worker' | 'team'): string =>
  typeof who === 'string' ? who : who.agent

/** One short line describing a criterion for a briefing; combined ops stay nested. */
export function describeCriterion(c: Criterion): string {
  switch (c.op) {
    case 'has':
      return `${holder(c.who)} holds ${c.count} ${c.item}`
    case 'at':
      return `${c.who} is within ${c.radius} of ${c.place}`
    case 'placed':
      return `${c.count} ${c.block} placed near ${c.near}`
    case 'killed':
      return `${c.count} ${c.entity} killed`
    case 'in_dimension':
      return `${holder(c.who)} in ${c.dimension}`
    case 'manual':
      return c.text
    case 'all':
    case 'any':
      return `${c.op} of: ${c.of.map(describeCriterion).join('; ')}`
  }
}

export const briefingLine = (task: Task): string =>
  `Task ${task.id} for ${task.milestone}: ${task.objective}. Done when ${describeCriterion(task.doneWhen)}.`

/** Believed-only evaluation from chest audits: team-has leaves count; everything else stays unknown. */
export function believedDone(c: Criterion, chest: Readonly<Record<string, number>>): boolean {
  if (c.op === 'has') return c.who === 'team' ? (chest[c.item] ?? 0) >= c.count : false
  if (c.op === 'all') return c.of.every((part) => believedDone(part, chest))
  if (c.op === 'any') return c.of.some((part) => believedDone(part, chest))
  return false
}

function teamHasItems(c: Criterion): readonly string[] {
  if (c.op === 'has') return c.who === 'team' ? [c.item] : []
  if (c.op === 'all' || c.op === 'any') return c.of.flatMap(teamHasItems)
  return []
}

const COMMANDER = 'Commander'

/** The mission packet for one of the commander's tasks; the strategy version keeps ids unique per revision. */
export function missionPacketOf(task: Task, strategyVersion: number): MissionPacket {
  return {
    id: `${task.id}-v${strategyVersion}`.slice(0, 32),
    from: COMMANDER,
    task,
    constraints: [],
    reportTo: COMMANDER,
    rendezvous: null,
    reward: null,
    standing: false,
  }
}

/** What a chest audit counts: the team-held items that the tasks and milestones name (form, not strategy). */
export function auditItems(tasks: readonly Task[], strategy: Strategy | null): readonly string[] {
  const named = tasks
    .flatMap((t) => teamHasItems(t.doneWhen))
    .concat((strategy?.milestones ?? []).flatMap((m) => teamHasItems(m.doneWhen)))
  return [...new Set(named)]
}

/** One line per milestone: its status and what the last chest audit counted for it. */
export function believedLines(
  strategy: Strategy | null,
  chest: Readonly<Record<string, number>>,
): readonly string[] {
  return (strategy?.milestones ?? []).map((m) => {
    const audit = teamHasItems(m.doneWhen)
      .map((item) => `${item} ${chest[item] ?? 0}`)
      .join(', ')
    const done = believedDone(m.doneWhen, chest)
    return `${m.id} (${m.status})${done ? ' believed done' : ''}: ${m.text}${audit ? ` — chest: ${audit}` : ''}`
  })
}
