import { describe, expect, it } from 'vitest'
import { createPortalMemory } from './links.js'

const OVERWORLD = { dimension: 'overworld', position: { x: 100, y: 64, z: 40 } }
const NETHER = { dimension: 'the_nether', position: { x: 12, y: 70, z: 5 } }

describe('portal memory', () => {
  it('starts empty', () => {
    const memory = createPortalMemory()
    expect(memory.latestIn('overworld')).toBeNull()
    expect(memory.destinationOf(OVERWORLD)).toBeNull()
    expect(memory.links()).toEqual([])
  })

  it('remembers the latest portal of each dimension', () => {
    const memory = createPortalMemory()
    memory.remember(OVERWORLD)
    memory.remember({ dimension: 'overworld', position: { x: 300, y: 64, z: 0 } })
    expect(memory.latestIn('overworld')?.position.x).toBe(300)
    expect(memory.latestIn('the_nether')).toBeNull()
  })

  it('links both ways and answers from either side', () => {
    const memory = createPortalMemory()
    memory.link(OVERWORLD, NETHER)
    expect(memory.destinationOf(OVERWORLD)).toEqual(NETHER)
    expect(memory.destinationOf(NETHER)).toEqual(OVERWORLD)
    expect(memory.latestIn('the_nether')).toEqual(NETHER)
  })

  it('treats a block next to a known portal block as the same portal', () => {
    const memory = createPortalMemory()
    memory.link(OVERWORLD, NETHER)
    const nearby = { dimension: 'overworld', position: { x: 101, y: 65, z: 40 } }
    expect(memory.destinationOf(nearby)).toEqual(NETHER)
    memory.remember(nearby)
    expect(memory.links()).toHaveLength(2)
  })

  it('replaces an old link when a portal is linked again', () => {
    const memory = createPortalMemory()
    memory.link(OVERWORLD, NETHER)
    const other = { dimension: 'the_nether', position: { x: 90, y: 70, z: 90 } }
    memory.link(OVERWORLD, other)
    expect(memory.destinationOf(OVERWORLD)).toEqual(other)
    expect(memory.links()).toHaveLength(2)
  })

  it('keeps separate memories separate', () => {
    const first = createPortalMemory()
    const second = createPortalMemory()
    first.remember(OVERWORLD)
    expect(second.latestIn('overworld')).toBeNull()
  })
})
