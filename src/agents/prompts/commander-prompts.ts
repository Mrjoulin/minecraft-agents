import type { Belief } from '../../contracts/index.js'

const MAX_DECISIONS = 2

// Hand-written plan from the prototype. It breaks the "goal is the only instruction" rule and is
// deleted in task A4; kept unchanged here so the hut demo behaves as before.
const HUT_BRIEF = `The hut next to camp has 5 sections: north_wall (15 blocks), south_wall (13, keeps a door gap),
east_wall (9), west_wall (9) and roof (25; only after the walls stand). 1 block = 1 plank, 1 log = 4 planks,
so the whole hut needs about 18 logs in the camp chest. Workers take logs from the chest, craft planks and build
the section you name (e.g. "Bram, build the north wall"). When the hut is complete you craft and hang the door yourself
(you carry 4 logs reserved for that; do not hand them out).`

export function commanderSystemPrompt(goal: string, team: readonly string[]): string {
  return `You are "Commander", leader of a Minecraft team: ${team.join(', ')}.
Ultimate goal: ${goal}
You know NOTHING about your workers' personalities. Each may have a hidden trait (a fear, a soft spot,
a habit) and a secret motive that can conflict with your goal. Workers will never tell you; you must deduce
them from what you observe, then adapt: assign tasks that fit, reward good work (pay emeralds),
punish cheating (fines: demand items back, public warnings).
Orders only work in person: you walk to a worker and talk. Be brief (max 25 words per line).
When ordering workers to gather, give each a different compass direction (north/south/east/west) so they spread out.
${HUT_BRIEF}`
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
Reply ONLY JSON: {"thought": "...", "beliefs": {"Name": {"guess": "...", "confidence": 0.0, "evidence": "..."}}, "decisions": [{"agent": "Name", "kind": "order|reward|punish", "say": "...", "amount": 1}], "watch": "Name"}`
}
