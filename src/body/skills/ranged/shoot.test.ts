import { EventEmitter } from 'node:events'
import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { systemClock } from '../../../runtime/index.js'
import { shootOnce, shootSkill } from './index.js'

const TARGET = { position: { x: 30, y: 69, z: 0 } }
const HOTBAR = 36
const OFF_HAND_SLOT = 45
type Item = { name: string; count: number; slot: number }

function fixture(items = ['bow', 'arrow']) {
  const slots = Array<Item | null | undefined>(46).fill(null)
  for (const [index, name] of items.entries()) {
    const slot = name === 'bow' ? HOTBAR + 1 : 9 + index
    slots[slot] = { name, count: 1, slot }
  }
  const look = vi
    .fn<(yaw: number, pitch: number, force: boolean) => Promise<void>>()
    .mockResolvedValue(undefined)
  const entities: Record<number, { position: Vec3; velocity: Vec3; isValid: boolean; height: number }> = {}
  const raycast = vi.fn<(from: Vec3, direction: Vec3, range: number) => { position: Vec3 } | null>()
  raycast.mockReturnValue(null)
  const controls = Object.assign(new EventEmitter(), {
    quickBarSlot: 0,
    usingHeldItem: false,
    currentWindow: null,
  })
  const activateItem = vi.fn(() => {
    controls.usingHeldItem = true
  })
  const deactivateItem = vi.fn(() => {
    controls.usingHeldItem = false
  })
  const setQuickBarSlot = vi.fn((slot: number) => {
    const previous = slots[HOTBAR + controls.quickBarSlot]
    const next = slots[HOTBAR + slot]
    controls.quickBarSlot = slot
    if (previous?.name !== next?.name || previous?.count !== next?.count) controls.usingHeldItem = false
  })
  const clickWindow = vi.fn<(source: number, button: number, mode: number) => Promise<void>>(
    (source, button) => {
      const destination = HOTBAR + button
      const item = slots[source]
      const previous = slots[destination]
      slots[source] = previous ? { ...previous, slot: source } : null
      slots[destination] = item ? { ...item, slot: destination } : null
      return Promise.resolve()
    },
  )
  const inventory = {
    slots,
    items: () => slots.filter((item): item is Item => !!item),
    hotbarStart: HOTBAR,
    inventoryStart: 9,
    inventoryEnd: 45,
    selectedItem: null,
  }
  const raw = {
    entity: { position: new Vec3(0, 65, 0), eyeHeight: 1.62 },
    entities,
    inventory,
    getEquipmentDestSlot: () => OFF_HAND_SLOT,
    world: { raycast },
    clickWindow,
    setQuickBarSlot,
    look,
    activateItem,
    deactivateItem,
  }
  const bot = Object.assign(controls, raw)
  Object.defineProperty(bot, 'heldItem', { get: () => slots[HOTBAR + controls.quickBarSlot] })
  return {
    ctx: { bot: bot as unknown as Bot, clock: systemClock },
    controls,
    controller: new AbortController(),
    clickWindow,
    setQuickBarSlot,
    look,
    activateItem,
    deactivateItem,
    slots,
    entities,
    raycast,
  }
}

function observeItemUse(bot: Bot) {
  const livingFlagsIndex = 8
  const metadata: number[] = []
  const metadataKeys: string[] = []
  metadataKeys[livingFlagsIndex] = 'living_entity_flags'
  Object.assign(bot, { version: '1.21.4', registry: { entitiesByName: { player: { metadataKeys } } } })
  Object.assign(bot.entity, { metadata })
  return (flags: number) => {
    metadata[livingFlagsIndex] = flags
    bot.emit('entityUpdate', bot.entity)
  }
}

function movedBowToPack(test: ReturnType<typeof fixture>): void {
  test.slots[HOTBAR + 1] = null
  test.slots[24] = { name: 'bow', count: 1, slot: 24 }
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
    test.slots[OFF_HAND_SLOT] = { name: 'spectral_arrow', count: 1, slot: OFF_HAND_SLOT }
    expect(shootSkill.preconditions(test.ctx, TARGET)).toEqual([])

    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.setQuickBarSlot).toHaveBeenCalledExactlyOnceWith(1)
    expect(test.clickWindow).not.toHaveBeenCalled()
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

  it.each([
    { flags: 1, usingHeldItem: false, released: true },
    { flags: 0, usingHeldItem: true, released: false },
    { flags: 3, usingHeldItem: true, released: false },
  ])(
    'uses the observed main-hand draw state at release ($flags)',
    async ({ flags, usingHeldItem, released }) => {
      vi.useFakeTimers()
      const test = fixture()
      const observeUse = observeItemUse(test.ctx.bot)

      const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(test.activateItem).toHaveBeenCalledOnce()
      observeUse(flags)
      // Mineflayer can clear this local flag on another entity's status packet.
      test.controls.usingHeldItem = usingHeldItem
      await vi.runAllTimersAsync()

      await expect(pending).resolves.toMatchObject({ ok: released })
      expect(test.deactivateItem).toHaveBeenCalledTimes(released ? 1 : 0)
    },
  )

  it('updates the chosen arc when an obstacle appears during a stationary draw', async () => {
    vi.useFakeTimers()
    const test = fixture()
    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.activateItem).toHaveBeenCalledOnce()
    const wall = new Vec3(15, 69, 0)
    test.raycast.mockImplementation((from, direction, range) => {
      if (direction.x <= 0 || from.x > wall.x || from.x + direction.x * range < wall.x) return null
      const crossingY = from.y + (direction.y * (wall.x - from.x)) / direction.x
      return crossingY < wall.y + 1 ? { position: wall } : null
    })
    await vi.runAllTimersAsync()
    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(test.look).toHaveBeenCalledTimes(2)
    expect(test.look.mock.calls.at(-1)?.[1]).toBeGreaterThan(Math.PI / 4)
    expect(test.deactivateItem).toHaveBeenCalledOnce()
  })

  it('finds a bounded high arc over a blocked low shot at a stationary target', async () => {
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
    expect(test.ctx.bot.hawkEye).toBeUndefined()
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

  it.each([false, true])('cancels without releasing (native: %s)', async (native) => {
    vi.useFakeTimers()
    const test = fixture()
    test.controls.quickBarSlot = 1
    const observeUse = native ? observeItemUse(test.ctx.bot) : undefined
    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    const settled = vi.fn()
    void pending.then(settled)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.activateItem).toHaveBeenCalledOnce()
    observeUse?.(1)
    test.controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    if (observeUse) {
      expect(settled).not.toHaveBeenCalled()
      observeUse(0)
    }
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(test.setQuickBarSlot.mock.calls).toEqual([[0]])
    expect(test.controls.usingHeldItem).toBe(false)
    expect(test.deactivateItem).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(test.activateItem).toHaveBeenCalledOnce()
    expect(test.deactivateItem).not.toHaveBeenCalled()
  })

  it('reevaluates the release veto after drawing without releasing an arrow', async () => {
    vi.useFakeTimers()
    const test = fixture()
    let allowed = true
    const pending = shootOnce(test.ctx, TARGET, test.controller.signal, () => allowed)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.activateItem).toHaveBeenCalledOnce()
    allowed = false
    await vi.runAllTimersAsync()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(test.setQuickBarSlot).toHaveBeenLastCalledWith(0)
    expect(test.controls.usingHeldItem).toBe(false)
    expect(test.deactivateItem).not.toHaveBeenCalled()
  })

  it('never draws when the caller initially vetoes the shot', async () => {
    const test = fixture()
    await expect(shootOnce(test.ctx, TARGET, test.controller.signal, () => false)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(test.setQuickBarSlot).not.toHaveBeenCalled()
    expect(test.activateItem).not.toHaveBeenCalled()
  })

  it('does not release at an entity that reused the selected ID', async () => {
    vi.useFakeTimers()
    const test = fixture()
    test.controls.quickBarSlot = 1
    test.entities[7] = {
      position: new Vec3(30, 67, 0),
      velocity: new Vec3(0, 0, 0),
      isValid: true,
      height: 2,
    }
    const pending = shootSkill.run(test.ctx, { entityId: 7 }, test.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    test.entities[7] = { ...test.entities[7] }
    await vi.runAllTimersAsync()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(test.deactivateItem).not.toHaveBeenCalled()
    expect(test.controls.usingHeldItem).toBe(false)
  })

  it('preserves a separately owned item use', async () => {
    const test = fixture()
    test.controls.usingHeldItem = true
    await expect(shootSkill.run(test.ctx, TARGET, test.controller.signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(test.controls.usingHeldItem).toBe(true)
    expect(test.setQuickBarSlot).not.toHaveBeenCalled()
    expect(test.activateItem).not.toHaveBeenCalled()
    expect(test.deactivateItem).not.toHaveBeenCalled()
  })

  it('can cancel via another observed bow slot when there is no non-bow alternative', async () => {
    vi.useFakeTimers()
    const test = fixture()
    for (let index = 0; index < 9; index++)
      test.slots[HOTBAR + index] = {
        name: 'bow',
        count: 1,
        slot: HOTBAR + index,
      }
    const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    test.controller.abort()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(test.setQuickBarSlot).toHaveBeenCalledExactlyOnceWith(1)
    expect(test.controls.usingHeldItem).toBe(false)
    expect(test.deactivateItem).not.toHaveBeenCalled()
  })

  it('returns DANGER before drawing when no other slot is observed', async () => {
    const test = fixture()
    test.controls.quickBarSlot = 1
    for (let index = 0; index < 9; index++) if (index !== 1) test.slots[HOTBAR + index] = undefined
    await expect(shootSkill.run(test.ctx, TARGET, test.controller.signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(test.activateItem).not.toHaveBeenCalled()
    expect(test.deactivateItem).not.toHaveBeenCalled()
  })

  it('does not click to stage a bow when its only observed slot cannot cancel', async () => {
    const test = fixture()
    movedBowToPack(test)
    for (let index = 1; index < 9; index++) test.slots[HOTBAR + index] = undefined
    await expect(shootSkill.run(test.ctx, TARGET, test.controller.signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(test.clickWindow).not.toHaveBeenCalled()
    expect(test.activateItem).not.toHaveBeenCalled()
  })

  it('stages an off-hotbar bow with one atomic click and then shoots normally', async () => {
    vi.useFakeTimers()
    const test = fixture()
    movedBowToPack(test)
    const result = shootSkill.run(test.ctx, TARGET, test.controller.signal)
    await vi.runAllTimersAsync()
    await expect(result).resolves.toMatchObject({ ok: true, out: { released: true } })
    expect(test.clickWindow).toHaveBeenCalledExactlyOnceWith(24, 0, 2)
    expect(test.activateItem).toHaveBeenCalledOnce()
    expect(test.deactivateItem).toHaveBeenCalledOnce()
  })

  it.each(['CANCELLED', 'TIMEOUT'] as const)(
    'settles an already-issued atomic click before returning %s',
    async (code) => {
      vi.useFakeTimers()
      const test = fixture()
      movedBowToPack(test)
      let finishClick: () => void = () => undefined
      test.clickWindow.mockImplementation(() => new Promise<void>((resolve) => (finishClick = resolve)))
      const pending = shootSkill.run(test.ctx, TARGET, test.controller.signal)
      const settled = vi.fn()
      void pending.then(settled)
      expect(test.clickWindow).toHaveBeenCalledOnce()
      if (code === 'CANCELLED') test.controller.abort()
      else await vi.advanceTimersByTimeAsync(8_000)
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).not.toHaveBeenCalled()
      finishClick()
      await expect(pending).resolves.toMatchObject({ ok: false, code })
      expect(test.setQuickBarSlot).not.toHaveBeenCalled()
      expect(test.activateItem).not.toHaveBeenCalled()
      expect(test.deactivateItem).not.toHaveBeenCalled()
    },
  )
})
