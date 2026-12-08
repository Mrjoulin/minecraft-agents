import { describe, expect, it } from 'vitest'
import type { BodyContext } from '../../context.js'
import { createSkillRegistry } from '../../skill-registry.js'
import { createEyeLog } from './eye-log.js'
import { registerStrongholdSkills } from './index.js'
import { createTriangulateSkill } from './triangulate-skill.js'

function bodyWithItems(items: readonly { name: string; count: number }[]): BodyContext {
  return { bot: { inventory: { items: () => items } } } as unknown as BodyContext
}

describe('registerStrongholdSkills', () => {
  const registry = createSkillRegistry<BodyContext>()
  const skills = registerStrongholdSkills(registry)

  it('registers the three catalogue names with no arguments', () => {
    expect(Object.keys(skills)).toEqual(['throwEye', 'triangulate', 'openEndPortal'])
    for (const name of ['throw_eye', 'triangulate', 'open_end_portal']) {
      expect(registry.get(name)?.prepare({}).success).toBe(true)
      expect(registry.get(name)?.prepare({ count: 1 }).success).toBe(false)
    }
  })

  it('names the missing eyes of ender', () => {
    const prepared = skills.throwEye.prepare({})
    if (!prepared.success) throw new Error('args rejected')
    expect(prepared.data.preconditions(bodyWithItems([]))).toEqual([{ need: 'ender_eye', count: 1 }])
    expect(prepared.data.preconditions(bodyWithItems([{ name: 'ender_eye', count: 2 }]))).toEqual([])
  })

  it('asks for a stronghold position before open_end_portal when none is known', () => {
    const prepared = skills.openEndPortal.prepare({})
    if (!prepared.success) throw new Error('args rejected')
    const ctx = {
      bot: { inventory: { items: () => [{ name: 'ender_eye', count: 12 }] }, findBlocks: () => [] },
    } as unknown as BodyContext
    expect(prepared.data.preconditions(ctx)).toEqual([{ need: 'stronghold_position' }])
  })
})

describe('triangulate skill', () => {
  const ctx = {} as BodyContext
  const run = (log: ReturnType<typeof createEyeLog>) =>
    createTriangulateSkill(log).run(ctx, {}, new AbortController().signal)
  const south = { x: 0, z: 1 }

  it('needs throws 200 blocks apart', () => {
    const log = createEyeLog()
    log.record({ origin: { x: 0, z: 0 }, direction: south })
    expect(createTriangulateSkill(log).preconditions(ctx, {})).toEqual([
      { need: 'eye_throws_200_blocks_apart' },
    ])
  })

  it('stores the crossing point of two throws as the estimate', async () => {
    const log = createEyeLog()
    const toward = (x: number, z: number) => {
      const length = Math.hypot(500 - x, 900 - z)
      return { x: (500 - x) / length, z: (900 - z) / length }
    }
    log.record({ origin: { x: 0, z: 0 }, direction: toward(0, 0) })
    log.record({ origin: { x: 300, z: -100 }, direction: toward(300, -100) })
    const result = await run(log)
    expect(result.ok).toBe(true)
    if (result.ok) expect([result.out.x, result.out.z]).toEqual([500, 900])
    expect(log.estimate()?.point.x).toBeCloseTo(500)
  })

  it('fails with a reason when the lines are parallel', async () => {
    const log = createEyeLog()
    log.record({ origin: { x: 0, z: 0 }, direction: south })
    log.record({ origin: { x: 300, z: 0 }, direction: south })
    const result = await run(log)
    expect(result).toMatchObject({ ok: false, code: 'INTERNAL' })
  })
})
