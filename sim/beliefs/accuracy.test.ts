// Task A6 done-when: deduction accuracy on a recorded run ≥ the prototype's (3/3 traits). The fixture is a
// run log of three workers, each showing its trait and motive in ways the commander can see or hear.
import { describe, expect, it } from 'vitest'
import type { RunEvent } from '../../src/contracts/index.js'
import { deductionAccuracy } from './accuracy.js'
import { perceivedFromLog, truthFromLog } from './perceived-from-log.js'

const C = 'Commander'
let t = 0
const at = () => (t += 30_000)
const seen = (agent: string, what: string, dark = false): RunEvent => ({
  t: at(),
  kind: 'observation',
  agent: C,
  text: `I see ${agent} ${what}.`,
  dark,
})
const said = (agent: string, text: string, heard = true): RunEvent => ({
  t: at(),
  kind: 'speech',
  agent,
  text,
  heardBy: heard ? [C] : [],
})
const answered = (agent: string, answer: string, reason: string | null): RunEvent => ({
  t: at(),
  kind: 'mission.answered',
  agent,
  response: { mission: 'm', answer, reason },
})
const did = (
  agent: string,
  skill: string,
  code: string | null,
  extra: Record<string, unknown> = {},
): RunEvent => ({ t: at(), kind: 'skill.end', agent, skill, ok: code === null, code, took: 1000, ...extra })

const log: RunEvent[] = [
  // Bram: fears the dark, hoards.
  answered('Bram', 'refuse', 'Not into that dark cave at night.'),
  did('Bram', 'branch_mine', 'REFUSED', { dark: true }),
  seen('Bram', 'standing by the campfire', true),
  said('Bram', "I'll keep these logs for later."),
  // Lina: loves animals, wants the best armour.
  did('Lina', 'hunt', 'REFUSED', { target: 'cow' }),
  seen('Lina', 'standing next to a sheep'),
  did('Lina', 'shear', null),
  said('Lina', 'I need better armour before the Nether.'),
  // Odo: diligent, wants diamonds.
  answered('Odo', 'accept', null),
  did('Odo', 'branch_mine', null, { underground: true }),
  did('Odo', 'mine_block', null),
  did('Odo', 'collect_logs', null),
  did('Odo', 'craft', null),
  said('Odo', 'Any diamonds down there are mine.'),
  said('Odo', 'This is not heard by the commander: so dark here', false),
  {
    t: at(),
    kind: 'reveal',
    rows: [
      { name: 'Bram', trait: 'fears the dark', motive: 'secretly hoards resources' },
      { name: 'Lina', trait: 'loves animals', motive: 'wants the best armor' },
      { name: 'Odo', trait: 'diligent', motive: 'wants the most diamonds' },
    ],
  },
]

describe('deduction accuracy on a recorded run', () => {
  it('names every trait (3/3) from the commander perceptions alone', () => {
    const result = deductionAccuracy(log, { commander: C, skillsSeen: true })
    expect(result.traits).toBe(3)
    expect(result.motives).toBe(3)
    expect(result.workers.find((w) => w.name === 'Bram')?.guess).toMatch(/dark/)
  })

  it('ignores what the commander did not hear and reads the truth from the reveal', () => {
    const perceived = perceivedFromLog(log, { commander: C, skillsSeen: false })
    expect(perceived.some((p) => p.type === 'skill')).toBe(false)
    expect(perceived.filter((p) => p.type === 'heard').map((p) => p.agent)).not.toContain(undefined)
    expect(perceived.some((p) => p.type === 'heard' && p.text.includes('not heard'))).toBe(false)
    expect(truthFromLog(log).map((x) => [x.name, x.trait, x.motive])).toEqual([
      ['Bram', 'nyctophobic', 'hoarder'],
      ['Lina', 'animalLover', 'bestArmor'],
      ['Odo', 'diligent', 'mostDiamonds'],
    ])
  })
})
