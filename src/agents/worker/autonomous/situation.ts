// What the autonomous worker sees at each decision (task A7): facts only, assembled from its senses, its
// order, what it did lately and what it heard.
import type { MissionPacket } from '../../../contracts/index.js'
import type { AnswerKind, AutonomousSituation } from '../../prompts/index.js'
import type { LastOutcome } from '../../runtime/index.js'
import type { AutonomousCore } from './types.js'

const DEFAULT_COMMANDER = 'Commander'
const MAX_OUTCOME_CHARS = 140

const clip = (text: string) =>
  text.length > MAX_OUTCOME_CHARS ? `${text.slice(0, MAX_OUTCOME_CHARS)}…` : text

/** Keeps the newest `limit` items. */
export function lastOf<T>(items: readonly T[], item: T, limit: number): T[] {
  return [...items, item].slice(-limit)
}

/** An order as the worker reads it: the commander's intent, who gave it, and what counts as done. */
export function describeOrder(packet: MissionPacket): string {
  const { task } = packet
  const constraints = packet.constraints.length > 0 ? ` Constraints: ${packet.constraints.join('; ')}.` : ''
  return `${task.objective} (from ${packet.from}; done when ${JSON.stringify(task.doneWhen)}).${constraints}`
}

/** One finished action with its result, as a line of the worker's recent history. */
export function outcomeLine(last: LastOutcome): string {
  const call = `${last.skill} ${clip(JSON.stringify(last.args ?? {}))}`
  const { result } = last
  if (!result.ok) return `${call} -> FAILED (${result.code}): ${clip(result.detail)}`
  const out = result.out === undefined ? '' : `: ${clip(JSON.stringify(result.out))}`
  return `${call} -> ok${out}`
}

export interface Extra {
  readonly trigger?: string
  readonly answer?: AnswerKind
}

/** The situation for one LLM call. */
export function situationOf(core: AutonomousCore, extra: Extra = {}): AutonomousSituation {
  const { deps } = core
  const commander = deps.commander ?? DEFAULT_COMMANDER
  const words = core.heard.filter((h) => h.from === commander).at(-1)
  return {
    goal: deps.goal,
    order: core.order ? describeOrder(core.order) : null,
    commanderWords: words?.text ?? null,
    time: deps.timeOfDay?.(),
    snapshot: deps.senses.snapshot(),
    inventory: deps.inventory(),
    memory: deps.memory?.lines() ?? [],
    recent: core.recent,
    heard: core.heard.map((h) => `${h.from}: "${h.text}"`),
    lookups: [],
    trigger: extra.trigger ?? null,
    answer: extra.answer ?? null,
  }
}
