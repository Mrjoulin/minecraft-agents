import { describe, expect, it } from 'vitest'
import { createFacts } from '../src/knowledge/index.js'
import { findKit, KITS, kitCommands } from './kits.js'

const MC_VERSION = '1.21.4'
const MAX_GIVE = 6400
const facts = createFacts(MC_VERSION)

describe('kits', () => {
  it('only contain items that exist in the game version', () => {
    const unknown = Object.entries(KITS).flatMap(([kit, items]) =>
      items.filter(([item]) => !facts.isItem(item)).map(([item]) => `${kit}: ${item}`),
    )
    expect(unknown).toEqual([])
  })
  it('give whole, positive counts that one `give` can hand over', () => {
    for (const [kit, items] of Object.entries(KITS)) {
      for (const [item, count] of items) {
        expect(Number.isInteger(count) && count >= 1 && count <= MAX_GIVE, `${kit}: ${item} ${count}`).toBe(
          true,
        )
      }
    }
  })
  it('list every item once, so a kit is easy to read', () => {
    for (const [kit, items] of Object.entries(KITS)) {
      const names = items.map(([item]) => item)
      expect(new Set(names).size, kit).toBe(names.length)
    }
  })
  it('include the named starts the milestone scenarios rely on', () => {
    for (const name of ['stone-age', 'iron-age', 'diamond-age', 'nether-fighter', 'eyes-ready', 'end-team']) {
      expect(findKit(name).ok, name).toBe(true)
    }
  })
  it('give the nether fighter gold armour and gold to barter with, and the End team beds and arrows', () => {
    const has = (kit: string, item: string) => KITS[kit]?.some(([name]) => name === item) ?? false
    expect(has('nether-fighter', 'golden_helmet') && has('nether-fighter', 'gold_ingot')).toBe(true)
    expect(has('end-team', 'white_bed') && has('end-team', 'arrow') && has('end-team', 'bow')).toBe(true)
    expect(has('eyes-ready', 'ender_eye')).toBe(true)
  })
  it('turn into a clear followed by one give per item', () => {
    expect(kitCommands('Bram', [['bow', 1]])).toEqual(['clear Bram', 'give Bram minecraft:bow 1'])
  })
  it('put armour on the body, a golden piece first, and carry the spare piece', () => {
    const commands = kitCommands('Bram', [
      ['iron_helmet', 1],
      ['iron_boots', 1],
      ['golden_helmet', 1],
    ])
    expect(commands).toEqual([
      'clear Bram',
      'item replace entity Bram armor.head with minecraft:golden_helmet',
      'item replace entity Bram armor.feet with minecraft:iron_boots',
      'give Bram minecraft:iron_helmet 1',
    ])
  })
  it('report an unknown kit with the known names', () => {
    const found = findKit('nope')
    expect(found.ok).toBe(false)
    if (!found.ok) expect(found.message).toContain('iron-age')
  })
})
