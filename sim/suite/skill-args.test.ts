import { describe, expect, it } from 'vitest'
import type { Body } from '../../src/contracts/index.js'
import { nearestEntityId, positionAtOwnLevel, positionBeside } from './skill-args.js'

function fakeBody(options: { y?: number; entityId?: number }): Body {
  const here = options.y === undefined ? null : { x: 10, y: options.y, z: 20 }
  const entity =
    options.entityId === undefined
      ? null
      : { id: options.entityId, name: 'zombie', position: { x: 0, y: 0, z: 0 } }
  return { position: () => here, nearestEntity: () => entity } as unknown as Body
}

describe('skill argument helpers', () => {
  it('read the id of the nearest entity, or null when none is in view', () => {
    expect(nearestEntityId(fakeBody({ entityId: 42 }), ['zombie'], 32)).toBe(42)
    expect(nearestEntityId(fakeBody({}), ['zombie'], 32)).toBeNull()
  })

  it('give a target the height the agent stands at, with a fallback', () => {
    expect(positionAtOwnLevel(fakeBody({ y: 70 }), { x: -540, z: -620 })).toEqual({ x: -540, y: 70, z: -620 })
    expect(positionAtOwnLevel(fakeBody({}), { x: 1, z: 2 })).toEqual({ x: 1, y: 64, z: 2 })
  })

  it('offset from the agent position, or give nothing when it has none', () => {
    expect(positionBeside(fakeBody({ y: 5 }), 1, 0, -2)).toEqual({ x: 11, y: 5, z: 18 })
    expect(positionBeside(fakeBody({}), 1, 0, 0)).toBeNull()
  })
})
