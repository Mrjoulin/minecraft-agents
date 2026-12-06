import { describe, expect, it } from 'vitest'
import { Vec3 } from 'vec3'
import { chooseTunnelDirection, checkTunnelStep, sideDirections, tunnelFoot } from './tunnel.js'

const current = new Vec3(0, 40, 0)
const lookup = (blocks: Record<string, string>) => (position: { x: number; y: number; z: number }) => {
  const name = blocks[`${position.x},${position.y},${position.z}`]
  return name === undefined ? { name: 'air' } : { name }
}

describe('tunnelFoot', () => {
  it('moves one block on the same layer', () => {
    expect(tunnelFoot(current, 1, 0)).toEqual({ x: 1, y: 40, z: 0 })
  })
})

describe('checkTunnelStep', () => {
  it('accepts a tunnel cell with a floor and open head space', () => {
    const result = checkTunnelStep(
      current,
      1,
      0,
      lookup({ '1,39,0': 'stone', '1,40,0': 'stone', '1,41,0': 'stone' }),
    )
    expect(result.safe).toBe(true)
  })

  it('refuses a tunnel cell without a floor', () => {
    const result = checkTunnelStep(current, 1, 0, lookup({}))
    expect(result.safe).toBe(false)
    expect(result.reason).toContain('no solid floor')
  })

  it('refuses a tunnel cell next to lava', () => {
    const result = checkTunnelStep(
      current,
      1,
      0,
      lookup({ '1,39,0': 'stone', '1,40,0': 'stone', '2,40,0': 'lava' }),
    )
    expect(result.safe).toBe(false)
    expect(result.reason).toContain('lava')
  })
})

describe('chooseTunnelDirection', () => {
  it('picks the first safe cardinal direction', () => {
    const result = chooseTunnelDirection(current, lookup({ '1,39,0': 'stone', '0,39,1': 'stone' }))
    expect(result).toEqual({ dx: 1, dz: 0 })
  })

  it('returns null when all four directions are blocked', () => {
    const blocked = {
      '1,39,0': 'stone',
      '-1,39,0': 'stone',
      '0,39,1': 'stone',
      '0,39,-1': 'stone',
      '1,40,0': 'lava',
      '-1,40,0': 'lava',
      '0,40,1': 'lava',
      '0,40,-1': 'lava',
    }
    expect(chooseTunnelDirection(current, lookup(blocked))).toBeNull()
  })
})

describe('sideDirections', () => {
  it('returns the two perpendicular directions', () => {
    expect(sideDirections({ dx: 1, dz: 0 })).toEqual([
      { dx: 0, dz: 1 },
      { dx: 0, dz: -1 },
    ])
  })
})
