// Replays a run log as the commander perceived it (task A6 harness): only its own observation lines,
// speech it heard and answers given to it, plus skill outcomes when the harness is told the commander
// could see them. Game Master only: it also reads the ground truth from the reveal.
import type { Perceived } from '../../src/agents/index.js'
import type { MotiveId, RunEvent, TraitId } from '../../src/contracts/index.js'
import { MOTIVES, TRAITS } from '../../src/personas/index.js'

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const SEEN = /^I see (\w+)/

export interface PerceiveOptions {
  readonly commander: string
  /** Fixture logs carry skill outcomes the commander watched; a real log needs sight checks first. */
  readonly skillsSeen: boolean
}

function fromSkill(e: RunEvent): Perceived | null {
  const agent = str(e['agent'])
  const skill = str(e['skill'])
  if (!agent || !skill) return null
  const outcome = e['code'] === 'REFUSED' ? 'refused' : e['ok'] === true ? 'ok' : 'failed'
  const dimension = str(e['dimension']) ?? 'overworld'
  return {
    type: 'skill',
    agent,
    at: e.t,
    skill,
    outcome,
    target: str(e['target']),
    setting: {
      dark: e['dark'] === true,
      underground: e['underground'] === true,
      dimension: dimension === 'the_nether' || dimension === 'the_end' ? dimension : 'overworld',
    },
  }
}

function fromEvent(e: RunEvent, o: PerceiveOptions): Perceived | null {
  const agent = str(e['agent'])
  const text = str(e['text'])
  if (e.kind === 'observation' && agent === o.commander && text) {
    const seen = SEEN.exec(text)?.[1]
    return seen ? { type: 'saw', agent: seen, at: e.t, text, dark: e['dark'] === true } : null
  }
  const heardBy = e['heardBy']
  if (
    e.kind === 'speech' &&
    agent &&
    agent !== o.commander &&
    text &&
    Array.isArray(heardBy) &&
    heardBy.includes(o.commander)
  ) {
    return { type: 'heard', agent, at: e.t, text }
  }
  const response = e['response'] as
    { answer?: 'accept' | 'negotiate' | 'refuse'; reason?: string | null } | undefined
  if (e.kind === 'mission.answered' && agent && response?.answer) {
    return { type: 'answer', agent, at: e.t, answer: response.answer, reason: response.reason ?? null }
  }
  if (e.kind === 'skill.end' && o.skillsSeen && agent !== o.commander) return fromSkill(e)
  return null
}

export function perceivedFromLog(
  events: readonly RunEvent[],
  options: PerceiveOptions,
): readonly Perceived[] {
  return events.flatMap((e) => fromEvent(e, options) ?? [])
}

export interface Truth {
  readonly name: string
  readonly trait: TraitId
  readonly motive: MotiveId
}

const byLabel = <K extends string>(parts: Readonly<Record<K, { label: string }>>, label: unknown): K | null =>
  (Object.entries(parts) as [K, { label: string }][]).find(([, p]) => p.label === label)?.[0] ?? null

/** The ground truth from a run's `reveal` event (Game Master only). */
export function truthFromLog(events: readonly RunEvent[]): readonly Truth[] {
  const reveal = events.find((e) => e.kind === 'reveal')
  const rows = (reveal?.['rows'] ?? []) as { name?: string; trait?: string; motive?: string }[]
  return rows.flatMap((r) => {
    const trait = byLabel(TRAITS, r.trait)
    const motive = byLabel(MOTIVES, r.motive)
    return r.name && trait && motive ? [{ name: r.name, trait, motive }] : []
  })
}
