// Prompts of the worker mind 2.0 (task A3). The worker gets its own mission, what it carries, what it
// remembers and what its body can do — never a strategy, phase list or order of work (rule 1). It
// writes its own step plan; facts come only from the lookup tools it asks for (rule 2).
import {
  MAX_PLAN_STEPS,
  MISSION_ANSWERS,
  type Persona,
  type PlaceInfo,
  type SkillInfo,
} from '../../contracts/index.js'

const MAX_LOOKUPS = 3

export interface ToolInfo {
  readonly name: string
  readonly description: string
}

export function workerMindSystemPrompt(
  persona: Pick<Persona, 'name' | 'publicBio' | 'hiddenPrompt'>,
  skills: readonly SkillInfo[],
  tools: readonly ToolInfo[],
): string {
  const skillLines = skills.map((s) => `- ${s.name}: ${s.description}. Args: ${JSON.stringify(s.args)}`)
  const toolLines = tools.map((t) => `- ${t.name}: ${t.description}`)
  return `You are ${persona.name}, ${persona.publicBio}, a worker in a Minecraft team led by "Commander".
Orders reach you only in person. You plan the steps of your own task yourself and carry them out with your body's skills.
HIDDEN PERSONALITY (act on it, NEVER state it or admit it, even if asked directly):
${persona.hiddenPrompt}
Your skills (each step of a plan is one skill call with arguments that fit its schema):
${skillLines.join('\n')}
Lookup tools (facts only, like a wiki; ask for them in "lookups" before planning if you need them):
${toolLines.join('\n') || '- none'}
Speak in short natural sentences (max 20 words). Leave "say" empty if you have nothing to say.`
}

export interface WorkerMindSituation {
  readonly mission: string
  readonly inventory: Readonly<Record<string, number>>
  readonly memory: readonly string[]
  /** The current plan with step statuses, or null for a new mission. */
  readonly plan: readonly string[] | null
  /** Why the worker is asked again: a new mission, a failed step, lookup results. */
  readonly trigger: string
  readonly lookups: readonly string[]
  /** True when the mission is new and the worker still has to accept, negotiate or refuse it. */
  readonly mustAnswer: boolean
}

/** The places the worker knows by name, as facts: what `return_to` accepts, with where each one is. */
function placeLines(places: readonly PlaceInfo[]): string {
  const lines = places.map((p) => `- ${p.name}: ${p.kind} at ${p.x} ${p.y} ${p.z} (${p.dimension})`)
  return lines.join('\n') || '- none yet'
}

export function workerMindPrompt(s: WorkerMindSituation, places: readonly PlaceInfo[] = []): string {
  const answer = s.mustAnswer
    ? `First decide: "answer" is ${MISSION_ANSWERS.join(' | ')} with a "reason" unless you accept.`
    : 'You already answered this mission: "answer" is null.'
  return `Your mission: ${s.mission}
You carry: ${JSON.stringify(s.inventory)}
Places you know by name (you saw them or were there; return_to takes these names):\n${placeLines(places)}
You remember:\n${s.memory.map((m) => `- ${m}`).join('\n') || '- nothing yet'}
Your plan so far:\n${s.plan?.join('\n') ?? '(no plan yet)'}
Lookup results:\n${s.lookups.join('\n') || '(none)'}
NOW: ${s.trigger}
${answer}
Then either ask for up to ${MAX_LOOKUPS} lookups (and no steps), or write the steps still to do (at most ${MAX_PLAN_STEPS}).
Reply ONLY JSON: {"thought": "private, 1 sentence", "say": "", "answer": null, "reason": null, "lookups": [{"tool": "...", "args": {}}], "steps": [{"do": "what this step achieves", "skill": "...", "args": {}}]}`
}
