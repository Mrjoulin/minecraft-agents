import { describe, expect, it } from 'vitest'
import {
  isCommandSyntaxError,
  parseClearCount,
  parseGameTime,
  parseInventory,
  parseScore,
} from './parse-replies.js'

describe('parseClearCount', () => {
  it('reads the matching count', () => {
    expect(parseClearCount('Found 12 matching item(s) on player Tester')).toBe(12)
  })
  it('reads 0 when nothing matched or the player is missing', () => {
    expect(parseClearCount('No items were found on player Tester')).toBe(0)
    expect(parseClearCount('No player was found')).toBe(0)
    expect(parseClearCount('')).toBe(0)
  })
})

describe('parseScore', () => {
  it('reads a score', () => {
    expect(parseScore('Tester has 2 [deaths]')).toBe(2)
  })
  it('reads 0 when no score is set', () => {
    expect(parseScore("Can't get value of deaths for Tester; none is set")).toBe(0)
  })
})

describe('parseGameTime', () => {
  it('reads ticks', () => {
    expect(parseGameTime('The time is 2714')).toBe(2714)
  })
  it('returns null for other replies', () => {
    expect(parseGameTime('Unknown command')).toBeNull()
  })
})

describe('isCommandSyntaxError', () => {
  it('flags rejected syntax', () => {
    expect(isCommandSyntaxError('Unknown or incomplete command, see below for errorfoo<--[HERE]')).toBe(true)
    expect(isCommandSyntaxError("Unknown item 'minecraft:nope'...ve X minecraft:nope 4<--[HERE]")).toBe(true)
  })
  it('lets game outcomes through', () => {
    expect(isCommandSyntaxError('No player was found')).toBe(false)
    expect(isCommandSyntaxError('Created new objective [deaths]')).toBe(false)
  })
})

describe('parseInventory', () => {
  it('sums counts per item', () => {
    const reply =
      'Tester has the following entity data: [{count: 2, Slot: 0b, id: "minecraft:oak_log"}, ' +
      '{Slot: 1b, count: 4, id: "minecraft:oak_planks"}, {count: 3, Slot: 2b, id: "minecraft:oak_planks"}]'
    expect(parseInventory(reply)).toEqual({ oak_log: 2, oak_planks: 7 })
  })
  it('ignores counts inside nested components', () => {
    const reply =
      'T has the following entity data: [{count: 1, Slot: 0b, id: "minecraft:bundle", components: ' +
      '{"minecraft:bundle_contents": [{count: 9, id: "minecraft:dirt"}]}}]'
    expect(parseInventory(reply)).toEqual({ bundle: 1 })
  })
  it('returns an empty inventory for anything else', () => {
    expect(parseInventory('No entity was found')).toEqual({})
    expect(parseInventory('T has the following entity data: []')).toEqual({})
  })
})
