import { describe, expect, it } from 'vitest'
import { createDeathLedger } from './death-ledger.js'

describe('death ledger', () => {
  it('hands causes back oldest first, per agent', () => {
    const ledger = createDeathLedger()
    ledger.note('Commander', 'skeleton shot from 14 blocks')
    ledger.note('Commander', 'zombie at 1 blocks')
    ledger.note('Bram', 'lava')
    expect(ledger.take('Commander')).toBe('skeleton shot from 14 blocks')
    expect(ledger.take('Bram')).toBe('lava')
    expect(ledger.take('Commander')).toBe('zombie at 1 blocks')
  })

  it('returns null when no body reported a cause', () => {
    const ledger = createDeathLedger()
    expect(ledger.take('Nobody')).toBeNull()
    ledger.note('A', 'fall of 9 blocks')
    ledger.take('A')
    expect(ledger.take('A')).toBeNull()
  })
})
