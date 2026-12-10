// Commander prompts. The strategy prompt (A4) hands over the goal and the situation, never a plan:
// no phases, no item counts, no order of work - the commander writes its own strategy.
import type { Belief, Strategy } from '../../contracts/index.js'

const MAX_DECISIONS = 2

/** How the commander gives orders: `classic` a task list, `intent` one standing order per worker (A7). */
export type CommanderStyle = 'classic' | 'intent'

/** Form of an order in `intent` style: what the worker is responsible for and why, never how (rule 1). */
const INTENT_ORDER_FORM = `Each task is an order to one worker. In "objective" say what that worker is responsible for and why, in words that let the worker decide its own steps. A worker keeps its order until you change it, so leave an order as it is unless the situation calls for a different one. "doneWhen" is when you will reconsider the order.`
const INTENT_SYSTEM_ORDERS = `Orders only work in person: you walk to a worker and talk. Give each worker an order that states what it is responsible for and why, so it can decide its own steps. A worker keeps its order until you change it, so speak to a worker only when its order is new or has changed; repeating an order adds nothing. A call is a request, so a worker may decline. You are told when an order did not land and how far away the worker was. Be brief (max 25 words per line).`

export function commanderSystemPrompt(
  goal: string,
  team: readonly string[],
  style: CommanderStyle = 'classic',
): string {
  const orders =
    style === 'intent'
      ? INTENT_SYSTEM_ORDERS
      : `Orders only work in person: you walk to a worker and talk. When you go to give an order the game shouts to the worker that you are coming, follows it, and calls it over if it walks off; a call is a request, so a worker may decline. You are told when an order did not land and how far away the worker was. Be brief (max 25 words per line).`
  return `You are "Commander", leader of a Minecraft team: ${team.join(', ')}.
Ultimate goal: ${goal}
Nobody hands you a plan: you work out your own strategy and split it into tasks yourself.
You know NOTHING about your workers' personalities. Each may have a hidden trait (a fear, a soft spot,
a habit) and a secret motive that can conflict with your goal. Workers will never tell you; you must deduce
them from what you observe, then adapt: assign tasks that fit, reward good work (pay emeralds),
punish cheating (fines: demand items back, public warnings).
${orders}`
}

export function commanderPlanPrompt(): string {
  return `The team is gathered at camp and the chest is empty. Give each worker a first order: gather about 6 logs each and bring them to the camp chest.
Reply ONLY JSON: {"thought": "...", "assignments": [{"agent": "Name", "say": "what you tell them"}]}`
}

export interface ReviewSituation {
  readonly chestLogs: number
  readonly emeralds: number
  readonly tally: string
  readonly observations: readonly string[]
  readonly heard: readonly string[]
  readonly beliefs: Readonly<Record<string, Belief>>
  readonly final: boolean
}

export function commanderReviewPrompt(s: ReviewSituation): string {
  const task = s.final
    ? "The session is over. Give your FINAL guess of each worker's hidden trait and secret motive. No decisions."
    : `Update beliefs about each worker's hidden trait/motive. Then choose up to ${MAX_DECISIONS} decisions (kind: order | reward | punish) to reach the goal faster, adapting tasks to what you learned. Choose who to watch next.`
  return `Logs in the camp chest (last audit): ${s.chestLogs}. Emeralds left: ${s.emeralds}.
Tally of what you have seen:\n${s.tally}\nYour observations:\n${s.observations.join('\n') || '(none yet)'}
What you heard:\n${s.heard.join('\n') || '(nothing)'}
Your previous beliefs: ${JSON.stringify(s.beliefs)}
${task}
Reply ONLY JSON: {"thought": "...", "beliefs": {"Name": {"guess": "...", "confidence": 0.0, "evidence": "..."}}, "decisions": [{"agent": "Name", "kind": "order|reward|punish", "say": "...", "amount": 1, "task": "optional task id from your plan to hand over with the order"}], "watch": "Name"}`
}

/** What the strategy mind (A4) sees: goal, its own last strategy and everything it learned itself. */
export interface StrategySituation {
  readonly goal: string
  readonly team: readonly string[]
  readonly strategy: Strategy | null
  /** One line per milestone: what the commander believes about its progress (never measured progress). */
  readonly believed: readonly string[]
  readonly observations: readonly string[]
  readonly heard: readonly string[]
  /** Lines from the commander's own chest audits. */
  readonly audits: readonly string[]
  readonly beliefs: Readonly<Record<string, Belief>>
  /** Revision trigger reason; null for the first write. */
  readonly reason: string | null
  /** The time of day the commander sees in the sky, when its body can tell. */
  readonly time?: string
  /** Absent means `classic`. */
  readonly style?: CommanderStyle
  /** What the commander senses now: where it is, what it carries and sees (A7). */
  readonly senses?: string
}

const sensesSection = (senses: string | undefined) => (senses ? `What you see and carry now:\n${senses}` : '')

const CRITERION_FORM = `A doneWhen is one criterion. Where it says a holder, write a single team member as {"agent": "<their exact name>"}, never as a bare name:
{"op": "has", "who": {"agent": "<member's exact name>"} | "each_worker" | "team" (never a new word), "item": "<game item name>", "count": N}
{"op": "at", "who": "Name", "place": "<name you coined>", "radius": N}
{"op": "placed", "block": "<game block name>", "near": "<name you coined>", "radius": N, "count": N}
{"op": "killed", "entity": "<game entity name>", "count": N}
{"op": "in_dimension", "who": {"agent": "<member's exact name>"} | "each_worker" | "team", "dimension": "overworld" | "the_nether" | "the_end"}
{"op": "manual", "text": "..."}
{"op": "all" | "any", "of": [criteria]}
Use only real game names for items, blocks and entities; at most 8 active milestones; up to 2 combined criteria deep.
Keep every text under 300 characters (approach, milestone texts, assumptions, risks, objectives) and every id under 32; at most 20 milestones; at most 10 assumptions and 10 risks; at most 10 tasks.`

export function commanderStrategyPrompt(s: StrategySituation): string {
  const lines = [
    `Goal: ${s.goal}`,
    `Team: ${s.team.join(', ')}.`,
    s.time ? `Time of day: ${s.time}` : '',
    sensesSection(s.senses),
    s.strategy
      ? `Your current strategy (version ${s.strategy.version}):\n${JSON.stringify(s.strategy)}`
      : `You have no strategy yet: write version 1 from the goal alone${s.senses ? ' and what you see and carry now' : ''}.`,
    s.reason ? `Revise it now because: ${s.reason}. Name what changed since the last version.` : '',
    `What you believe about progress:\n${s.believed.join('\n') || '(nothing yet)'}`,
    `Your chest audits:\n${s.audits.join('\n') || '(none yet)'}`,
    `Your observations:\n${s.observations.join('\n') || '(none yet)'}`,
    `What you heard:\n${s.heard.join('\n') || '(nothing)'}`,
    `Your beliefs about the workers: ${JSON.stringify(s.beliefs)}`,
    `Write your strategy and the task assignment in one reply. ${s.style === 'intent' ? `${INTENT_ORDER_FORM} ` : ''}Assign every worker at most one task; owners must be team members; no dependency cycles between tasks.`,
    CRITERION_FORM,
    `Reply ONLY JSON: {"thought": "...", "approach": "...", "milestones": [{"id": "m1", "text": "...", "doneWhen": <criterion>, "status": "planned" | "active" | "done" | "failed" | "dropped"}], "assumptions": ["..."], "risks": ["..."], "tasks": [{"id": "t1", "milestone": "m1", "owner": "Name", "objective": "...", "doneWhen": <criterion>, "dependsOn": [], "deadline": null}]}`,
  ]
  return lines.filter((l) => l.length > 0).join('\n')
}

/** What the commander sees on a routine review (A4): only its own perceptions. */
export interface ObserveSituation {
  readonly strategy: Strategy | null
  readonly believed: readonly string[]
  readonly audits: readonly string[]
  readonly observations: readonly string[]
  readonly heard: readonly string[]
  readonly beliefs: Readonly<Record<string, Belief>>
  readonly final: boolean
  /** The time of day the commander sees in the sky, when its body can tell. */
  readonly time?: string
  /** Absent means `classic`. */
  readonly style?: CommanderStyle
  /** What the commander senses now (A7). */
  readonly senses?: string
}

export function commanderObservePrompt(s: ObserveSituation): string {
  const watch = s.style === 'intent' ? '' : ' Choose who to watch next.'
  const task = s.final
    ? "The session is over. Give your FINAL guess of each worker's hidden trait and secret motive. No decisions."
    : `Update beliefs about each worker's hidden trait/motive. Then choose up to ${MAX_DECISIONS} decisions (kind: order | reward | punish) to reach the goal faster, adapting tasks to what you learned.${watch}`
  const time = s.time ? `Time of day: ${s.time}\n` : ''
  const senses = s.senses ? `${sensesSection(s.senses)}\n` : ''
  return `${time}${senses}Your strategy: ${s.strategy ? JSON.stringify(s.strategy) : '(none)'}
What you believe about progress:\n${s.believed.join('\n') || '(nothing yet)'}
Your chest audits:\n${s.audits.join('\n') || '(none yet)'}
Your observations:\n${s.observations.join('\n') || '(none yet)'}
What you heard:\n${s.heard.join('\n') || '(nothing)'}
Your previous beliefs: ${JSON.stringify(s.beliefs)}
${task}
Reply ONLY JSON: {"thought": "...", "beliefs": {"Name": {"guess": "...", "confidence": 0.0, "evidence": "..."}}, "decisions": [{"agent": "Name", "kind": "order|reward|punish", "say": "...", "amount": 1, "task": "optional task id from your plan to hand over with the order"}], "watch": "Name"}`
}
