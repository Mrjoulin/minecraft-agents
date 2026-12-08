import { describe, expect, it } from 'vitest'
import {
  isObjectiveReady,
  parseDimension,
  parseEntityTest,
  parseItemList,
  parseScoreReading,
} from './rcon-replies.js'

describe('parseItemList', () => {
  it('sums counts per item and ignores nested components', () => {
    const reply =
      'Bram has the following entity data: [{count: 4, Slot: 0b, id: "minecraft:oak_log"}, ' +
      '{count: 2, Slot: 1b, id: "minecraft:oak_log"}, ' +
      '{count: 1, Slot: 2b, id: "minecraft:stone_pickaxe", components: {"minecraft:damage": 3, "minecraft:lore": [{count: 9, id: "minecraft:x"}]}}]'
    expect(parseItemList(reply)).toEqual({ oak_log: 6, stone_pickaxe: 1 })
  })

  it('reads an empty inventory as no items', () => {
    expect(parseItemList('Bram has the following entity data: []')).toEqual({})
  })

  it('is null for a player who is not on the server', () => {
    expect(parseItemList('No entity was found')).toBeNull()
  })

  it('is null when the reply is not entity data', () => {
    expect(parseItemList('Unknown or incomplete command')).toBeNull()
  })
})

describe('parseDimension', () => {
  it('reads the three dimensions', () => {
    const reply = (d: string) => `Bram has the following entity data: "minecraft:${d}"`
    expect(parseDimension(reply('overworld'))).toBe('overworld')
    expect(parseDimension(reply('the_nether'))).toBe('the_nether')
    expect(parseDimension(reply('the_end'))).toBe('the_end')
  })

  it('is null for an unknown dimension or a missing player', () => {
    expect(parseDimension('Bram has the following entity data: "minecraft:mars"')).toBeNull()
    expect(parseDimension('No entity was found')).toBeNull()
  })
})

describe('parseEntityTest', () => {
  it('reads a pass with its count, a failure as 0, and anything else as null', () => {
    expect(parseEntityTest('Test passed, count: 10')).toBe(10)
    expect(parseEntityTest('Test failed')).toBe(0)
    expect(parseEntityTest('Unknown or incomplete command')).toBeNull()
  })
})

describe('parseScoreReading', () => {
  it('reads a value, an unset score and a missing objective', () => {
    expect(parseScoreReading('Bram has 3 [gm_placed_chest]')).toEqual({ kind: 'value', value: 3 })
    expect(parseScoreReading("Can't get value of gm_placed_chest for Bram; none is set")).toEqual({
      kind: 'value',
      value: 0,
    })
    expect(parseScoreReading("Unknown scoreboard objective 'gm_placed_chest'")).toEqual({ kind: 'missing' })
  })

  it('is null for anything else', () => {
    expect(parseScoreReading('<--[HERE]')).toBeNull()
  })
})

describe('isObjectiveReady', () => {
  it('accepts a created objective or one that is already there', () => {
    expect(isObjectiveReady('Created new objective [x]')).toBe(true)
    expect(isObjectiveReady('An objective already exists by that name')).toBe(true)
    expect(isObjectiveReady('Unknown criterion')).toBe(false)
  })
})
