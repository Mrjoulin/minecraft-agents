// Standing orders for the `intent` commander style (A7): which worker holds which order, and which asks
// for work are already answered. Pure bookkeeping on what the commander itself said and heard; it never
// decides what an order says (rule 1).
import type { Task } from '../../contracts/index.js'

/** An order's wording with case, punctuation and spacing removed: "Chop logs." equals "chop  logs". */
const normalise = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

interface Ask {
  readonly speaker: string
  readonly at: number
}

export interface IntentTracker {
  /** True when `owner` already holds an order equivalent to this task's. */
  holds(owner: string, task: Task): boolean
  /** The tasks whose owners hold no equivalent order yet. */
  needingOrder(tasks: readonly Task[]): readonly Task[]
  /** The commander has given `owner` the order for `task`. */
  delivered(owner: string, task: Task, at: number): void
  /** The first briefing round is over. */
  firstBriefingDone(at: number): void
  /** A worker asked for work; `line` is how it sits in what the commander heard. */
  noteAsk(line: string, speaker: string, at: number): void
  /** The ask came before the first briefing ended, or from a worker ordered since: nothing to answer. */
  isStaleAsk(line: string): boolean
}

export function createIntentTracker(): IntentTracker {
  let held: ReadonlyMap<string, string> = new Map()
  let orderedAt: ReadonlyMap<string, number> = new Map()
  let asks: ReadonlyMap<string, Ask> = new Map()
  let firstBriefingEndedAt: number | null = null

  const holds = (owner: string, task: Task) => held.get(owner) === normalise(task.objective)
  return Object.freeze({
    holds,
    needingOrder: (tasks: readonly Task[]) => tasks.filter((task) => !holds(task.owner, task)),
    delivered(owner: string, task: Task, at: number) {
      held = new Map(held).set(owner, normalise(task.objective))
      orderedAt = new Map(orderedAt).set(owner, at)
    },
    firstBriefingDone(at: number) {
      firstBriefingEndedAt ??= at
    },
    noteAsk(line: string, speaker: string, at: number) {
      asks = new Map(asks).set(line, { speaker, at })
    },
    isStaleAsk(line: string) {
      const ask = asks.get(line)
      if (!ask) return false
      if (firstBriefingEndedAt === null || ask.at <= firstBriefingEndedAt) return true
      return (orderedAt.get(ask.speaker) ?? Number.NEGATIVE_INFINITY) >= ask.at
    },
  })
}
