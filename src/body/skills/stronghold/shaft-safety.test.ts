import { describe, expect, it } from 'vitest'
import { shaftHazard } from './shaft-safety.js'

const FEET = { x: 0, y: 64, z: 0 }
const world = (blocks: Record<string, string>) => (p: { x: number; y: number; z: number }) => ({
  name: blocks[`${p.x},${p.y},${p.z}`] ?? 'stone',
})

describe('shaftHazard', () => {
  it('lets a dig through solid rock go ahead', () => {
    expect(shaftHazard(FEET, world({}))).toBeNull()
  })

  it('stops for lava or water in the shaft below', () => {
    expect(shaftHazard(FEET, world({ '0,62,0': 'lava' }))).toContain('lava 2 blocks below')
    expect(shaftHazard(FEET, world({ '0,63,0': 'water' }))).toContain('water 1 blocks below')
  })

  it('stops for liquid beside the shaft', () => {
    expect(shaftHazard(FEET, world({ '1,63,0': 'lava' }))).toContain('beside the shaft')
    expect(shaftHazard(FEET, world({ '0,61,-1': 'water' }))).toContain('beside the shaft')
  })

  it('stops when the bot stands in or under water, which would flood the shaft', () => {
    expect(shaftHazard(FEET, world({ '0,64,0': 'water' }))).toContain('flood')
    expect(shaftHazard(FEET, world({ '0,66,0': 'water' }))).toContain('flood')
    expect(shaftHazard(FEET, world({ '0,67,0': 'water' }))).toBeNull()
  })

  it('ignores liquid deeper than the checked layers', () => {
    expect(shaftHazard(FEET, world({ '0,60,0': 'lava' }))).toBeNull()
  })
})
