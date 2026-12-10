import { describe, expect, it } from 'vitest'
import { minedAs } from './blocks.js'
import { planApproach, REACH_BLOCKS } from './approach.js'

const solid = () => ({ name: 'stone' })
const feet = { x: 0, y: 64, z: 0 }

describe('planApproach', () => {
  it('digs only the block in front of the feet or head, where its drop can be picked up', () => {
    expect(planApproach(feet, { x: 1, y: 64, z: 0 }, solid)).toEqual({ kind: 'dig' })
    expect(planApproach(feet, { x: 0, y: 65, z: -1 }, solid)).toEqual({ kind: 'dig' })
    expect(planApproach(feet, { x: 1, y: 62, z: 0 }, solid)).toMatchObject({ kind: 'step', dy: -1 })
  })
  it('steps down and sideways towards buried stone, never straight down', () => {
    expect(planApproach(feet, { x: 6, y: 58, z: 0 }, solid)).toEqual({ kind: 'step', dx: 1, dy: -1, dz: 0 })
    const below = planApproach(feet, { x: 0, y: 56, z: 0 }, solid)
    expect(below).toMatchObject({ kind: 'step', dy: -1 })
    expect(below.kind === 'step' && (below.dx !== 0 || below.dz !== 0)).toBe(true)
  })
  it('steps level when the block is at the same height', () => {
    expect(planApproach(feet, { x: 0, y: 64, z: 9 }, solid)).toEqual({ kind: 'step', dx: 0, dy: 0, dz: 1 })
  })
  it('gives up when the way is lava or the block is far above', () => {
    const lava = (p: { y: number }) => ({ name: p.y === 63 ? 'stone' : 'lava' })
    expect(planApproach(feet, { x: 9, y: 64, z: 0 }, lava).kind).toBe('blocked')
    expect(planApproach(feet, { x: 0, y: 64 + REACH_BLOCKS + 3, z: 0 }, solid).kind).toBe('blocked')
  })
})

describe('minedAs', () => {
  it('mines cobblestone as stone and leaves other blocks alone', () => {
    expect(minedAs('cobblestone')).toBe('stone')
    expect(minedAs('cobbled_deepslate')).toBe('deepslate')
    expect(minedAs('iron_ore')).toBe('iron_ore')
  })
})
