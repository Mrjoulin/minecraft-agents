import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { systemClock } from '../../../runtime/index.js'
import { shootSkill } from './index.js'

const TARGET = { position: { x: 30, y: 69, z: 0 } }
const OFF_HAND_SLOT = 45

function fixture(items = ['bow', 'arrow']) {
  const inventory = items.map((name) => ({ name, count: 1 }))
  const equip = vi.fn<(item: { name: string }) => Promise<void>>().mockResolvedValue(undefined)
  const look = vi
    .fn<(yaw: number, pitch: number, force: boolean) => Promise<void>>()
    .mockResolvedValue(undefined)
  const activateItem = vi.fn<() => void>()
  const deactivateItem = vi.fn<() => void>()
  const slots: ({ name: string; count: number } | undefined)[] = []
  const entities: Record<number, { position: Vec3; velocity: Vec3; isValid: boolean; height: number }> = {}
  const raycast = vi.fn<(from: Vec3, direction: Vec3, range: number) => { position: Vec3 } | null>()
  raycast.mockReturnValue(null)
  // The fake covers the shooting, ammunition, and raycast ports of Mineflayer.
  const bot = {
    entity: { position: new Vec3(0, 65, 0), eyeHeight: 1.62 },
    entities,
    inventory: { items: () => inventory, slots },
    getEquipmentDestSlot: () => OFF_HAND_SLOT,
    world: { raycast },
    equip,
    look,
    activateItem,
    deactivateItem,
  } as unknown as Bot
  return {
    ctx: { bot, clock: systemClock },
    controller: new AbortController(),
    equip,
    look,
    activateItem,
    deactivateItem,
    slots,
    entities,
    raycast,
  }
}

afterEach(() => vi.useRealTimers())

describe('shoot skill', () => {
  it('accepts a position or an entity id, but not both', () => {
    expect(shootSkill.args.safeParse(TARGET).success).toBe(true)
    expect(shootSkill.args.safeParse({ entityId: 7 }).success).toBe(true)
    expect(shootSkill.args.safeParse({ ...TARGET, entityId: 7 }).success).toBe(false)
    expect(shootSkill.args.safeParse({ entityId: -7 }).success).toBe(false)
  })

  it.each([
    { items: ['arrow'], need: 'bow', code: 'NO_TOOL' },
    { items: ['bow'], need: 'arrow', code: 'NO_MATERIAL' },
  ])('reports missing $need without drawing', async ({ items, need, code }) => {
    const test = fixture(items)
    expect(shootSkill.preconditions(test.ctx, TARGET)).toContainEqual({ need })
    await expect(shootSkill.run(test.ctx, TARGET, test.controller.signal)).resolves.toMatchObject({
      ok: false,
      code,
    })
    expect(test.activateItem).not.toHaveBeenCalled()
  })

  it('aims a low shot and draws and releases one arrow with off-hand ammunition', async () => {
    vi.useFakeTimers()
    const test = fixture(['bow'])
    test.slots[OFF_HAND_SLOT] = { name: 'spectral_arrow', count: 1 }
    expect(shootSkill.preconditions(test.ctx, TARGET)).toEqual([])

    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.equip).toHaveBeenCalledWith({ name: 'bow', count: 1 }, 'hand')
    expect(test.activateItem).toHaveBeenCalledOnce()
    expect(test.deactivateItem).not.toHaveBeenCalled()
    const angles = test.look.mock.calls.at(-1)
    expect(angles?.[0]).toBeCloseTo(-Math.PI / 2)
    expect(angles?.[1]).toBeGreaterThan(0)
    expect(angles?.[1]).toBeLessThan(Math.PI / 4)

    await vi.runAllTimersAsync()
    await expect(pending).resolves.toMatchObject({ ok: true, out: { released: true } })
    expect(test.deactivateItem).toHaveBeenCalledOnce()
  })

  it('uses Hawkeye to find a higher arc over an obstacle', async () => {
    vi.useFakeTimers()
    const test = fixture()
    const wall = new Vec3(15, 69, 0)
    test.raycast.mockImplementation((from, direction, range) => {
      if (direction.x <= 0 || from.x > wall.x || from.x + direction.x * range < wall.x) return null
      const crossingY = from.y + (direction.y * (wall.x - from.x)) / direction.x
      return crossingY < wall.y + 1 ? { position: wall } : null
    })
    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.runAllTimersAsync()

    const result = await pending
    if (!result.ok) throw new Error(result.detail)
    expect(result.out).toEqual({ released: true })
    expect(test.look.mock.calls.at(-1)?.[1]).toBeGreaterThan(Math.PI / 4)
    expect(test.deactivateItem).toHaveBeenCalledOnce()
  })

  it('adjusts aim if a target moves while the bow is drawn', async () => {
    vi.useFakeTimers()
    const test = fixture()
    const target = { position: new Vec3(30, 67, 0), velocity: new Vec3(0, 0, 0), isValid: true, height: 2 }
    test.entities[7] = target
    const pending = shootSkill.run(test.ctx, { entityId: 7 }, test.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.activateItem).toHaveBeenCalledOnce()
    target.position.z += 4
    await vi.runAllTimersAsync()

    await expect(pending).resolves.toMatchObject({ ok: true, out: { released: true } })
    expect(test.look).toHaveBeenCalledTimes(2)
    expect(test.look.mock.calls.at(-1)?.[0]).toBeCloseTo(Math.atan2(-30, -4))
    expect(test.look.mock.calls.at(-1)?.[2]).toBe(false)
  })

  it('returns TARGET_GONE for an unseen entity before drawing', async () => {
    const test = fixture()
    await expect(shootSkill.run(test.ctx, { entityId: 7 }, test.controller.signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    expect(test.activateItem).not.toHaveBeenCalled()
  })

  it('releases the draw immediately on abort and performs no late action', async () => {
    vi.useFakeTimers()
    const test = fixture()
    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.activateItem).toHaveBeenCalledOnce()
    test.controller.abort()

    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(test.deactivateItem).toHaveBeenCalledOnce()
    await vi.runAllTimersAsync()
    expect(test.activateItem).toHaveBeenCalledOnce()
    expect(test.deactivateItem).toHaveBeenCalledOnce()
  })

  it('bounds a stuck equip acknowledgement without drawing afterwards', async () => {
    vi.useFakeTimers()
    const test = fixture()
    let finishEquip: () => void = () => undefined
    test.equip.mockImplementation(() => new Promise<void>((resolve) => (finishEquip = resolve)))
    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.runAllTimersAsync()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
    finishEquip()
    await vi.runAllTimersAsync()
    expect(test.activateItem).not.toHaveBeenCalled()
    expect(test.deactivateItem).not.toHaveBeenCalled()
  })
})
