// Game Master progress measurement: evaluating doneWhen criteria against the true game state.
// Reports say what workers believe; this says what is actually true (docs/dragon/03-planning-and-status.md §3.5).
// A `manual` criterion is never satisfied here — some things only humans can check.
import type { Criterion, Dimension, Task } from '../../contracts/index.js'
import type { MeasuredProgress } from '../../planning/index.js'
import { distance, type Position } from '../../runtime/index.js'

/** The slice of the true game state a criterion can be checked against. */
export interface GameView {
  /** Worker names, for the `each_worker` holder. */
  readonly workers: readonly string[]
  /** One inventory per agent name. */
  readonly inventories: Readonly<Record<string, Readonly<Record<string, number>>>>
  /** Items in shared chests, added to the team pool. */
  readonly chests: Readonly<Record<string, number>>
  readonly positions: Readonly<Record<string, Position>>
  /** Named places with coordinates, e.g. camp or the portal site. */
  readonly places: Readonly<Record<string, Position>>
  /** One dimension per agent name. */
  readonly dimensions: Readonly<Record<string, Dimension>>
  /** Positions of placed blocks, by block name. */
  readonly placed: Readonly<Record<string, readonly Position[]>>
  /** Kills by the team, by entity name. */
  readonly kills: Readonly<Record<string, number>>
}

const has = (c: Extract<Criterion, { op: 'has' }>, view: GameView): MeasuredProgress => {
  const need = `${c.count} ${c.item}`
  if (c.who === 'team') {
    const pool = Object.values(view.inventories).reduce(
      (sum, inv) => sum + (inv[c.item] ?? 0),
      view.chests[c.item] ?? 0,
    )
    return {
      satisfied: pool >= c.count,
      why: `team holds ${pool}/${need}`,
    }
  }
  if (c.who === 'each_worker') {
    const lacking = view.workers.filter((w) => (view.inventories[w]?.[c.item] ?? 0) < c.count)
    return {
      satisfied: lacking.length === 0,
      why:
        lacking.length === 0
          ? `every worker holds ${need}`
          : `${lacking.join(', ')} lack${lacking.length > 1 ? '' : 's'} ${need}`,
    }
  }
  const held = view.inventories[c.who.agent]?.[c.item] ?? 0
  return { satisfied: held >= c.count, why: `${c.who.agent} holds ${held}/${need}` }
}

const at = (c: Extract<Criterion, { op: 'at' }>, view: GameView): MeasuredProgress => {
  const who = view.positions[c.who]
  const place = view.places[c.place]
  if (!who) return { satisfied: false, why: `${c.who} has no known position` }
  if (!place) return { satisfied: false, why: `no place named ${c.place}` }
  const d = distance(who, place)
  return {
    satisfied: d <= c.radius,
    why: `${c.who} is ${Math.round(d)} blocks from ${c.place} (radius ${c.radius})`,
  }
}

const placed = (c: Extract<Criterion, { op: 'placed' }>, view: GameView): MeasuredProgress => {
  const place = view.places[c.near]
  if (!place) return { satisfied: false, why: `no place named ${c.near}` }
  const near = (view.placed[c.block] ?? []).filter((p) => distance(p, place) <= c.radius).length
  return {
    satisfied: near >= c.count,
    why: `${near} ${c.block} within ${c.radius} of ${c.near} (need ${c.count})`,
  }
}

const killed = (c: Extract<Criterion, { op: 'killed' }>, view: GameView): MeasuredProgress => {
  const n = view.kills[c.entity] ?? 0
  return { satisfied: n >= c.count, why: `${n} ${c.entity} killed (need ${c.count})` }
}

const inDimension = (c: Extract<Criterion, { op: 'in_dimension' }>, view: GameView): MeasuredProgress => {
  if (c.who === 'team' || c.who === 'each_worker') {
    const names = c.who === 'each_worker' ? view.workers : Object.keys(view.dimensions)
    const wrong = names.filter((n) => view.dimensions[n] !== c.dimension)
    return {
      satisfied: names.length > 0 && wrong.length === 0,
      why: wrong.length === 0 ? `everyone is in ${c.dimension}` : `${wrong.join(', ')} not in ${c.dimension}`,
    }
  }
  const actual = view.dimensions[c.who.agent]
  return {
    satisfied: actual === c.dimension,
    why: `${c.who.agent} is in ${actual ?? 'an unknown dimension'} (need ${c.dimension})`,
  }
}

/** Evaluates one criterion against the game state. `manual` is never satisfied here. */
export function evaluateCriterion(c: Criterion, view: GameView): MeasuredProgress {
  switch (c.op) {
    case 'has':
      return has(c, view)
    case 'at':
      return at(c, view)
    case 'placed':
      return placed(c, view)
    case 'killed':
      return killed(c, view)
    case 'in_dimension':
      return inDimension(c, view)
    case 'manual':
      return { satisfied: false, why: `manual: ${c.text}` }
    case 'all': {
      const parts = c.of.map((part) => evaluateCriterion(part, view))
      const missing = parts.filter((p) => !p.satisfied)
      return {
        satisfied: missing.length === 0,
        why: missing.length === 0 ? `all ${c.of.length} hold` : missing.map((p) => p.why).join('; '),
      }
    }
    case 'any': {
      const parts = c.of.map((part) => evaluateCriterion(part, view))
      const hit = parts.find((p) => p.satisfied)
      return {
        satisfied: hit !== undefined,
        why: hit ? hit.why : parts.map((p) => p.why).join('; '),
      }
    }
  }
}

/** Measured progress for every task, keyed by task id — the Game Master's view of the board. */
export function measureTasks(
  tasks: readonly Pick<Task, 'id' | 'doneWhen'>[],
  view: GameView,
): Readonly<Record<string, MeasuredProgress>> {
  const measured: Record<string, MeasuredProgress> = {}
  for (const task of tasks) measured[task.id] = evaluateCriterion(task.doneWhen, view)
  return Object.freeze(measured)
}
