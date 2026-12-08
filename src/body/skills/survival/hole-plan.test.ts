import { describe, expect, it } from 'vitest'
import type { Position } from '../../../runtime/index.js'
import { holeProblem, oreProbes, planHole, stepStaysClosed, type CellFacts } from './hole-plan.js'
import { gained } from './night-mining.js'

const key = (p: Position) => `${p.x},${p.y},${p.z}`
const DIRT: CellFacts = { name: 'dirt', full: true, liquid: false, harvestable: true }
const AIR: CellFacts = { name: 'air', full: false, liquid: false, harvestable: true }
const WATER: CellFacts = { name: 'water', full: false, liquid: true, harvestable: false }

/** Solid dirt below y 64 and air above, with cells overridden by `changes`. */
function ground(changes: Readonly<Record<string, CellFacts>> = {}) {
  return (p: Position): CellFacts => changes[key(p)] ?? (p.y < 64 ? DIRT : AIR)
}

const FEET = { x: 0, y: 64, z: 0 }

describe('planHole', () => {
  it('digs three blocks down, stands at the bottom and puts the lid back against a wall', () => {
    expect(planHole(FEET, ground())).toEqual({
      dig: [
        { x: 0, y: 63, z: 0 },
        { x: 0, y: 62, z: 0 },
        { x: 0, y: 61, z: 0 },
      ],
      foot: { x: 0, y: 61, z: 0 },
      lid: { x: 0, y: 63, z: 0 },
      lidAgainst: { x: 1, y: 63, z: 0 },
    })
  })
  it('refuses ground next to water, ground that drops nothing, open walls and falling blocks', () => {
    expect(holeProblem(FEET, ground({ '1,62,0': WATER }))).toBe('liquid next to the hole')
    const stone = { name: 'stone', full: true, liquid: false, harvestable: false }
    expect(holeProblem(FEET, ground({ '0,62,0': stone }))).toBe('stone drops nothing with the carried tools')
    expect(holeProblem(FEET, ground({ '0,61,1': AIR }))).toBe('the walls of the hole are not solid')
    expect(holeProblem(FEET, ground({ '0,60,0': AIR }))).toBe('no solid floor under the hole')
    const sand = { ...DIRT, name: 'sand' }
    expect(holeProblem(FEET, ground({ '0,63,0': sand }))).toBe('sand cannot be dug into')
    expect(planHole(FEET, ground({ '0,63,0': sand }))).toBeNull()
  })
})

describe('night tunnels', () => {
  const foot = { x: 0, y: 61, z: 0 }
  it('take a step only where walls, roof and the rock ahead stay solid', () => {
    expect(stepStaysClosed({ x: 1, y: 61, z: 0 }, 1, 0, ground())).toBe(true)
    // A cave beside the next step, or just ahead of it, would let mobs in.
    expect(stepStaysClosed({ x: 1, y: 61, z: 0 }, 1, 0, ground({ '1,62,1': AIR }))).toBe(false)
    expect(stepStaysClosed({ x: 1, y: 61, z: 0 }, 1, 0, ground({ '2,61,0': AIR }))).toBe(false)
    expect(stepStaysClosed({ x: 1, y: 61, z: 0 }, 1, 0, ground({ '1,63,0': AIR }))).toBe(false)
  })
  it('look for ore in the walls ahead and beside, the roof and the floor, never behind', () => {
    const probes = oreProbes(foot, 1, 0).map(key)
    expect(probes).toHaveLength(8)
    expect(probes).not.toContain('-1,61,0')
    expect(probes).toContain('0,63,0')
    expect(probes).toContain('0,60,0')
  })
})

describe('gained', () => {
  it('lists only what the agent holds more of than before', () => {
    expect(gained({ dirt: 3, coal: 1 }, { dirt: 2, coal: 4, raw_iron: 2 })).toEqual({ coal: 3, raw_iron: 2 })
  })
})
