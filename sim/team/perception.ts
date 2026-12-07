// The commander's own perceptions for its belief tracker (A6), taken from the run's events as they are
// recorded: speech it heard, answers given to it, and skill outcomes of workers inside its sight radius.
// Nothing from personas, memories or private plans reaches the tracker.
import type { BeliefTracker, Perceived } from '../../src/agents/index.js'
import type { Body, EventData, EventKind, RecordEvent, RunEvent } from '../../src/contracts/index.js'
import { distance } from '../../src/runtime/index.js'

/** Below this height a worker is underground (for evidence about the dark). */
const UNDERGROUND_Y = 50

export interface PerceptionDeps {
  readonly commander: string
  readonly body: Body
  readonly sightRadius: number
  readonly tracker: BeliefTracker
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

function skillSeen(deps: PerceptionDeps, data: EventData, at: number): Perceived | null {
  const agent = str(data['agent'])
  const skill = str(data['skill'])
  const me = deps.body.position()
  const them = agent ? deps.body.playerPosition(agent) : null
  if (!agent || !skill || agent === deps.commander || !me || !them) return null
  if (distance(me, them) > deps.sightRadius) return null
  const outcome = data['code'] === 'REFUSED' ? 'refused' : data['ok'] === true ? 'ok' : 'failed'
  const setting = {
    dark: deps.body.isDark(),
    underground: them.y < UNDERGROUND_Y,
    dimension: 'overworld' as const,
  }
  return { type: 'skill', agent, at, skill, outcome, target: null, setting }
}

/** What one recorded event tells the commander, if anything. */
export function perceive(
  deps: PerceptionDeps,
  kind: EventKind,
  data: EventData,
  at: number,
): Perceived | null {
  const agent = str(data['agent'])
  if (kind === 'skill.end') return skillSeen(deps, data, at)
  const heardBy = data['heardBy']
  const text = str(data['text'])
  if (kind === 'speech' && agent && agent !== deps.commander && text && Array.isArray(heardBy)) {
    return heardBy.includes(deps.commander) ? { type: 'heard', agent, at, text } : null
  }
  const response = data['response'] as
    { answer?: 'accept' | 'negotiate' | 'refuse'; reason?: string | null } | undefined
  if (kind === 'mission.answered' && agent && response?.answer) {
    return { type: 'answer', agent, at, answer: response.answer, reason: response.reason ?? null }
  }
  return null
}

/** A `record` that also feeds the commander's belief tracker with what it perceived. */
export function perceivingRecord(record: RecordEvent, deps: PerceptionDeps): RecordEvent {
  return (kind, data = {}): RunEvent => {
    const event = record(kind, data)
    const seen = perceive(deps, kind, data, event.t)
    if (seen) deps.tracker.perceive(seen)
    return event
  }
}
