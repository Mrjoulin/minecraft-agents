import { describe, expect, it, vi } from 'vitest'
import { position, type Position } from '../../../runtime/index.js'
import { inspectEndFooting } from './end-footing.js'

const START = position(0.5, 65, 0.5)
const SOLID = { shapes: [[0, 0, 0, 1, 1, 1] as const] }
const AIR = { shapes: [] }

describe('inspectEndFooting', () => {
  it('accepts a surveyed level stretch with full support under every crossed column', () => {
    const world = { blockAt: vi.fn<(p: Position) => typeof SOLID>(() => SOLID) }
    expect(inspectEndFooting(world, START, position(2.5, 65, 0.5))).toBe('supported')
    expect(world.blockAt).toHaveBeenCalledTimes(3)
  })

  it('rejects a gap between supported endpoints', () => {
    const world = { blockAt: ({ x }: { x: number }) => (x === 1 ? AIR : SOLID) }
    expect(inspectEndFooting(world, START, position(2.5, 65, 0.5))).toBe('unsupported')
  })

  it('requires support under the player footprint when the centre is still on the ledge', () => {
    const world = { blockAt: ({ x }: { x: number }) => (x === 1 ? AIR : SOLID) }
    const edge = position(0.9, 65, 0.5)
    expect(inspectEndFooting(world, edge, edge)).toBe('unsupported')
  })

  it('distinguishes unobserved terrain from observed lack of support', () => {
    const world = { blockAt: ({ x }: { x: number }) => (x === 1 ? null : SOLID) }
    expect(inspectEndFooting(world, START, position(1.5, 65, 0.5))).toBe('unknown')
  })

  it('does not certify a partial collision shape as a full-block floor', () => {
    const world = { blockAt: () => ({ shapes: [[0, 0, 0, 1, 0.5, 1] as const] }) }
    expect(inspectEndFooting(world, START, START)).toBe('unsupported')
  })

  it('does not inspect a level sweep for non-level or out-of-range moves', () => {
    const world = { blockAt: vi.fn(() => SOLID) }
    expect(inspectEndFooting(world, START, position(1.5, 66, 0.5))).toBe('unknown')
    expect(inspectEndFooting(world, START, position(128.5, 65, 0.5))).toBe('unknown')
    expect(world.blockAt).not.toHaveBeenCalled()
  })
})
