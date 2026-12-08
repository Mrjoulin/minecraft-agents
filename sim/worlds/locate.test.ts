import { describe, expect, it } from 'vitest'
import { STRUCTURE_QUERIES, locateCommand, parseLocate } from './locate.js'

describe('parseLocate', () => {
  it('reads positive coordinates and the distance', () => {
    expect(parseLocate('The nearest minecraft:stronghold is at [1712, ~, 768] (1905 blocks away)')).toEqual({
      x: 1712,
      z: 768,
      distanceBlocks: 1905,
    })
  })

  it('reads negative coordinates without a distance', () => {
    expect(parseLocate('The nearest minecraft:fortress is at [-80, ~, -192]')).toEqual({
      x: -80,
      z: -192,
      distanceBlocks: null,
    })
  })

  it('returns null for a reply that has no location', () => {
    expect(parseLocate('Could not find a structure of type minecraft:stronghold')).toBeNull()
    expect(parseLocate('')).toBeNull()
  })

  it('reads a biome reply, which has a height instead of a tilde', () => {
    expect(
      parseLocate(
        'The nearest #minecraft:is_forest (minecraft:forest) is at [160, 70, -160] (226 blocks away)',
      ),
    ).toEqual({ x: 160, z: -160, distanceBlocks: 226 })
  })
})

describe('locateCommand', () => {
  it('queries the overworld directly from the world spawn', () => {
    expect(locateCommand('stronghold', 'overworld')).toBe('locate structure minecraft:stronghold')
  })

  it('names a structure tag with a hash', () => {
    expect(locateCommand('#village', 'overworld')).toBe('locate structure #minecraft:village')
  })

  it('runs the query in the structure dimension', () => {
    expect(locateCommand('fortress', 'the_nether')).toBe(
      'execute in minecraft:the_nether run locate structure minecraft:fortress',
    )
  })

  it('searches from an origin when one is given', () => {
    expect(locateCommand('bastion_remnant', 'the_nether', { x: -5, z: 12 })).toBe(
      'execute in minecraft:the_nether positioned -5 64 12 run locate structure minecraft:bastion_remnant',
    )
  })
})

describe('structure queries', () => {
  it('asks for the structures a pool world needs, with the ruined portal optional', () => {
    expect(STRUCTURE_QUERIES.map((query) => query.place)).toEqual([
      'stronghold',
      'village',
      'ruined-portal',
      'fortress',
      'bastion',
    ])
    expect(STRUCTURE_QUERIES.filter((query) => !query.required).map((q) => q.place)).toEqual([
      'ruined-portal',
    ])
    expect(STRUCTURE_QUERIES.filter((query) => query.dimension === 'the_nether')).toHaveLength(2)
  })

  it('asks for each village type on its own, because the tag query can miss a nearer one', () => {
    const village = STRUCTURE_QUERIES.find((query) => query.place === 'village')
    expect(village?.structures).toHaveLength(5)
    expect(village?.structures).toContain('village_plains')
    expect(village?.structures.some((s) => s.startsWith('#'))).toBe(false)
  })
})
