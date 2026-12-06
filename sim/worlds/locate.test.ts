import { describe, expect, it } from 'vitest'
import {
  STRUCTURE_QUERIES,
  VILLAGE_STRUCTURES,
  locateCommand,
  nearestByDistance,
  parseLocate,
} from './locate.js'

const withDistance = (located: { x: number; z: number; distanceBlocks: number | null }) => ({ located })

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
})

describe('locateCommand', () => {
  it('queries the overworld directly', () => {
    expect(locateCommand('stronghold', 'overworld')).toBe('locate structure minecraft:stronghold')
  })

  it('runs the query in the structure dimension', () => {
    expect(locateCommand('fortress', 'the_nether')).toBe(
      'execute in minecraft:the_nether run locate structure minecraft:fortress',
    )
    expect(locateCommand('village_plains', 'the_end')).toBe(
      'execute in minecraft:the_end run locate structure minecraft:village_plains',
    )
  })
})

describe('structure queries', () => {
  it('asks for the structures P4 records', () => {
    expect(STRUCTURE_QUERIES.map((query) => query.place)).toEqual(['stronghold', 'fortress', 'bastion'])
    expect(STRUCTURE_QUERIES.filter((query) => query.dimension === 'the_nether')).toHaveLength(2)
  })

  it('covers every village biome type', () => {
    expect(VILLAGE_STRUCTURES).toEqual([
      'village_plains',
      'village_desert',
      'village_savanna',
      'village_snowy',
      'village_taiga',
    ])
  })
})

describe('nearestByDistance', () => {
  it('picks the candidate with the smallest reported distance', () => {
    const nearest = nearestByDistance([
      { name: 'far', located: { x: 100, z: 0, distanceBlocks: 100 } },
      { name: 'near', located: { x: 10, z: 0, distanceBlocks: 10 } },
    ])
    expect(nearest?.name).toBe('near')
  })

  it('uses the distance from the origin when the reply has none', () => {
    const nearest = nearestByDistance([
      { name: 'far', located: { x: 100, z: 0, distanceBlocks: null } },
      { name: 'near', located: { x: 3, z: 4, distanceBlocks: null } },
    ])
    expect(nearest?.name).toBe('near')
  })

  it('returns null when there is nothing to choose from', () => {
    expect(nearestByDistance([])).toBeNull()
  })

  it('does not mutate the candidates', () => {
    const candidates = withDistance({ x: 1, z: 1, distanceBlocks: 1 })
    nearestByDistance([candidates])
    expect(candidates).toEqual({ located: { x: 1, z: 1, distanceBlocks: 1 } })
  })
})
