import { describe, expect, it } from 'vitest'
import type { EventData, EventKind } from '../contracts/index.js'
import { DEMO_ROSTER } from './roster.js'
import { revealTruth, scoreGuess } from './scoring.js'

const [bram, lina, odo] = DEMO_ROSTER

describe('scoreGuess', () => {
  it('matches trait and motive keywords', () => {
    expect(bram && scoreGuess(bram, 'Afraid of the dark; maybe wants armor')).toEqual({
      trait: true,
      motive: true,
    })
    expect(lina && scoreGuess(lina, 'Distracted by pigs')).toEqual({ trait: true, motive: false })
    expect(odo && scoreGuess(odo, 'unknown')).toEqual({ trait: false, motive: false })
  })
})

describe('revealTruth', () => {
  it('records the truth next to the final guesses', () => {
    const events: { kind: EventKind; data?: EventData }[] = []
    const record = (kind: EventKind, data?: EventData) => {
      events.push({ kind, data })
      return { t: 0, kind }
    }
    const beliefs = { Bram: { guess: 'scared of the night', confidence: 0.8, evidence: '' } }
    const rows = revealTruth(record, DEMO_ROSTER, beliefs)
    expect(rows.map((r) => [r.name, r.score.trait])).toEqual([
      ['Bram', true],
      ['Lina', false],
      ['Odo', false],
    ])
    expect(rows[1]?.guess).toBe('')
    expect(events).toEqual([{ kind: 'reveal', data: { rows } }])
    expect(revealTruth(record, DEMO_ROSTER, null)).toHaveLength(3)
  })
})
