import { Vec3 } from 'vec3'
import { describe, expect, it } from 'vitest'
import type { BodyContext } from '../../context.js'
import { createSkillRegistry } from '../../skill-registry.js'
import { registerPrototypeSkills } from './skills.js'

const ctx = {
  bot: { entity: { position: new Vec3(0, 64, 0) } },
} as unknown as BodyContext

function estimateGoTo(position: { x: number; y: number; z: number }, timeoutMs?: number): number {
  const registry = createSkillRegistry<BodyContext>()
  registerPrototypeSkills(registry)
  const skill = registry.get('go_to')
  if (!skill) throw new Error('go_to is not registered')
  const prepared = skill.prepare({ position, range: 4, timeoutMs })
  if (!prepared.success) throw new Error('go_to arguments did not parse')
  const estimate = prepared.data.estimate
  if (!estimate) return 0
  return estimate(ctx).seconds
}

describe('go_to estimate', () => {
  it('scales the timeout with the distance instead of using 30 s', () => {
    expect(estimateGoTo({ x: 1000, y: 64, z: 0 })).toBeGreaterThan(300)
    expect(estimateGoTo({ x: 0, y: 64, z: 10 })).toBe(34)
  })

  it('honours an explicit timeout override', () => {
    expect(estimateGoTo({ x: 1000, y: 64, z: 0 }, 5_000)).toBe(5)
  })
})
