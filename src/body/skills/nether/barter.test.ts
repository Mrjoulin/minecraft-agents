import { EventEmitter } from 'node:events'
import minecraftData from 'minecraft-data'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { barter } from './barter.js'

type Bot = BodyContext['bot']
const PIGLIN_ID = 4
const BOT_ID = 2
const JAVA_DATA = minecraftData('1.21.4')
const TRADE_RANGE = 3
const START_DISTANCE = 8
const ADMIRE_MS = 6_000
const STEP_DEADLINE_MS = 20_000
const AT = { piglinId: PIGLIN_ID }
const GOLD = { name: 'gold_ingot', count: 2 }
const HELMET = { name: 'golden_helmet', count: 1 }

function setup(heldItem: typeof GOLD | null = GOLD) {
  const piglin = {
    id: PIGLIN_ID,
    name: 'piglin',
    isValid: true,
    position: new Vec3(2, 0, 0),
    metadata: [false],
  }
  const entity = { id: BOT_ID, position: new Vec3(0, 0, 0), eyeHeight: 1.6 }
  const client = new EventEmitter()
  const slot = vi.fn(() => 0)
  const cursor = vi.fn<() => typeof piglin | null>(() => piglin)
  const inventory = vi.fn(() => [GOLD])
  const raycast = vi.fn<() => object | null>(() => null)
  const slots: (typeof HELMET | undefined)[] = [HELMET]
  const originalMovement = {}
  const pathfinder = {
    goal: null as object | null,
    movements: originalMovement,
    goto: vi.fn().mockResolvedValue(undefined),
    setGoal: vi.fn((goal: object | null) => {
      pathfinder.goal = goal
    }),
    setMovements: vi.fn((movements: object) => {
      pathfinder.movements = movements
    }),
  }
  const equip = vi.fn().mockResolvedValue(undefined)
  const activateEntity = vi.fn().mockResolvedValue(undefined)
  const visible: Record<number, object> = { [PIGLIN_ID]: piglin }
  const bot = Object.assign(new EventEmitter(), {
    entity,
    entities: visible,
    heldItem,
    world: { raycast },
    registry: { ...JAVA_DATA, entitiesByName: { piglin: { metadataKeys: ['baby'] } } },
    blockAt: vi.fn(() => ({ name: 'stone' })),
    getEquipmentDestSlot: slot,
    inventory: { items: inventory, emptySlotCount: () => 1, slots },
    entityAtCursor: cursor,
    lookAt: vi.fn().mockResolvedValue(undefined),
    equip,
    activateEntity,
    pathfinder,
    _client: client,
  })
  // The fake implements only the Mineflayer surface exercised by the barter skill.
  const ctx = { bot: bot as unknown as Bot, clock: systemClock }
  const controller = new AbortController()
  const run = () => barter.run(ctx, AT, controller.signal)
  const acceptGold = () => inventory.mockReturnValue([{ ...GOLD, count: GOLD.count - 1 }])
  function drop(id: number, name: string, count: number, position: Vec3) {
    const item = { id, name: 'item', isValid: true, position, getDroppedItem: () => ({ name, count }) }
    visible[id] = item
    bot.emit('itemDrop', item)
  }
  function collect(id: number, count: number, collector = BOT_ID) {
    client.emit('collect', { collectedEntityId: id, collectorEntityId: collector, pickupItemCount: count })
  }
  return {
    acceptGold,
    activateEntity,
    bot,
    client,
    collect,
    controller,
    ctx,
    cursor,
    drop,
    equip,
    inventory,
    originalMovement,
    pathfinder,
    piglin,
    raycast,
    run,
    slots,
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('barter', () => {
  it('uses one held ingot on the selected adult and reports the observed pickup count', async () => {
    const fixture = setup()
    fixture.drop(14, 'leather', 4, fixture.piglin.position)
    fixture.activateEntity.mockImplementation(() => {
      fixture.acceptGold()
      setTimeout(() => {
        fixture.drop(15, 'gravel', 8, fixture.piglin.position)
        fixture.collect(14, 4)
        fixture.collect(15, 6, 8)
        fixture.collect(15, 2)
      }, ADMIRE_MS)
      return Promise.resolve()
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ADMIRE_MS + 100)
    await expect(pending).resolves.toMatchObject({ ok: true, out: { spent: 1, items: { gravel: 2 } } })
    expect(fixture.equip).toHaveBeenCalledExactlyOnceWith(GOLD, 'hand')
    expect(fixture.activateEntity).toHaveBeenCalledExactlyOnceWith(fixture.piglin)
    expect(fixture.bot.listenerCount('itemDrop')).toBe(0)
    expect(fixture.client.listenerCount('collect')).toBe(0)
  })

  it('equips a carried golden helmet before paying the selected piglin', async () => {
    const fixture = setup()
    fixture.slots[0] = { name: 'iron_helmet', count: 1 }
    fixture.inventory.mockReturnValue([GOLD, HELMET])
    fixture.equip.mockImplementation((_item, destination: unknown) => {
      if (destination === 'head') fixture.slots[0] = HELMET
      return Promise.resolve()
    })
    fixture.activateEntity.mockImplementation(() => {
      expect(fixture.slots[0]).toBe(HELMET)
      fixture.acceptGold()
      setTimeout(() => {
        fixture.drop(15, 'gravel', 2, fixture.piglin.position)
        fixture.collect(15, 2)
      }, ADMIRE_MS)
      return Promise.resolve()
    })
    expect(barter.preconditions(fixture.ctx, AT)).toEqual([])
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ADMIRE_MS + 100)
    await expect(pending).resolves.toMatchObject({ ok: true, out: { spent: 1, items: { gravel: 2 } } })
    expect(fixture.equip).toHaveBeenNthCalledWith(1, HELMET, 'head')
    expect(fixture.equip).toHaveBeenNthCalledWith(2, GOLD, 'hand')
    expect(fixture.activateEntity).toHaveBeenCalledOnce()
  })

  it('rejects babies, missing gold, and targets that cannot be seen', async () => {
    const baby = setup()
    baby.piglin.metadata[0] = true
    await expect(baby.run()).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(baby.activateEntity).not.toHaveBeenCalled()

    const empty = setup()
    empty.inventory.mockReturnValue([])
    expect(barter.preconditions(empty.ctx, AT)).toContainEqual({ need: 'gold_ingot', count: 1 })
    await expect(empty.run()).resolves.toMatchObject({ ok: false, code: 'NO_MATERIAL' })
    expect(empty.activateEntity).not.toHaveBeenCalled()

    const occluded = setup()
    occluded.cursor.mockReturnValue(null)
    await expect(occluded.run()).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(occluded.activateEntity).not.toHaveBeenCalled()
  })

  it('checks the world segment even when the cursor selects a piglin behind a block', async () => {
    const fixture = setup()
    fixture.raycast.mockReturnValue({})
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(fixture.activateEntity).not.toHaveBeenCalled()
  })

  it('does not use a piglin when the requested ingot was not equipped', async () => {
    const fixture = setup(null)
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'NO_MATERIAL' })
    expect(fixture.activateEntity).not.toHaveBeenCalled()
  })

  it('uses safe Nether movement for the dropped item and releases it on abort', async () => {
    const fixture = setup()
    fixture.pathfinder.goto.mockImplementation((goal: object) => {
      fixture.pathfinder.goal = goal
      return new Promise<void>(() => undefined)
    })
    fixture.activateEntity.mockImplementation(() => {
      fixture.acceptGold()
      setTimeout(() => {
        fixture.drop(15, 'gravel', 8, fixture.piglin.position)
      }, ADMIRE_MS)
      return Promise.resolve()
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ADMIRE_MS + 1_000)
    expect(fixture.pathfinder.goto).toHaveBeenCalledOnce()
    expect(fixture.pathfinder.movements).toMatchObject({ canDig: false, allowParkour: false })
    fixture.controller.abort()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(fixture.pathfinder.setGoal).toHaveBeenCalledExactlyOnceWith(null)
    expect(fixture.pathfinder.movements).toBe(fixture.originalMovement)
    expect(fixture.bot.listenerCount('physicsTick')).toBe(0)
  })

  it('waits for airborne loot and retries its latest ground position without paying again', async () => {
    const fixture = setup()
    const movingDrop = new Vec3(2, 1.75, 0)
    fixture.activateEntity.mockImplementation(() => {
      fixture.acceptGold()
      setTimeout(() => {
        fixture.drop(15, 'gravel', 2, movingDrop)
        setTimeout(() => {
          movingDrop.set(2.2, 0.125, 0)
        }, 200)
      }, ADMIRE_MS)
      return Promise.resolve()
    })
    fixture.pathfinder.goto
      .mockImplementationOnce(() => {
        movingDrop.set(3.2, 0.125, 0)
        return Promise.reject(new Error('No path to the goal!'))
      })
      .mockImplementationOnce(() => {
        fixture.collect(15, 2)
        return Promise.resolve()
      })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ADMIRE_MS + 100)
    expect(fixture.pathfinder.goto).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3_000)
    await expect(pending).resolves.toMatchObject({ ok: true, out: { spent: 1, items: { gravel: 2 } } })
    expect(fixture.pathfinder.goto).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ x: 2, y: 0, rangeSq: 1 }),
    )
    expect(fixture.pathfinder.goto).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ x: 3, y: 0, rangeSq: 0 }),
    )
    expect(fixture.activateEntity).toHaveBeenCalledOnce()
  })

  it('reports the last loot position and path error when both attempts fail', async () => {
    const fixture = setup()
    fixture.activateEntity.mockImplementation(() => {
      fixture.acceptGold()
      setTimeout(() => {
        fixture.drop(15, 'gravel', 2, fixture.piglin.position)
      }, ADMIRE_MS)
      return Promise.resolve()
    })
    fixture.pathfinder.goto.mockRejectedValue(new Error('No path to the goal!'))
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ADMIRE_MS + 3_000)
    const result = await pending
    if (result.ok) throw new Error('Expected both pickup paths to fail')
    expect(result.code).toBe('NO_PATH')
    expect(result.detail).toMatch(/2, 0, 0.*No path to the goal!/)
    expect(fixture.pathfinder.goto).toHaveBeenCalledTimes(2)
    expect(fixture.activateEntity).toHaveBeenCalledOnce()
  })

  it('reports the pickup when the loot path fails after collection', async () => {
    const fixture = setup()
    fixture.pathfinder.goto.mockImplementation(() => {
      fixture.collect(15, 2)
      return Promise.reject(new Error('Loot path ended'))
    })
    fixture.activateEntity.mockImplementation(() => {
      fixture.acceptGold()
      setTimeout(() => {
        fixture.drop(15, 'gravel', 2, fixture.piglin.position)
      }, ADMIRE_MS)
      return Promise.resolve()
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ADMIRE_MS + 1_000)
    await expect(pending).resolves.toMatchObject({ ok: true, out: { spent: 1, items: { gravel: 2 } } })
  })

  it('cancels a paid barter without submitting another payment or leaving observers', async () => {
    const fixture = setup()
    fixture.activateEntity.mockImplementation(() => {
      fixture.acceptGold()
      return Promise.resolve()
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(100)
    fixture.controller.abort()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(fixture.activateEntity).toHaveBeenCalledOnce()
    expect(fixture.bot.listenerCount('itemDrop')).toBe(0)
    expect(fixture.client.listenerCount('collect')).toBe(0)
  })

  it('times out and removes observers when a paid offer yields no pickup', async () => {
    const fixture = setup()
    fixture.activateEntity.mockImplementation(() => {
      fixture.acceptGold()
      return Promise.resolve()
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
    expect(fixture.activateEntity).toHaveBeenCalledOnce()
    expect(fixture.bot.listenerCount('itemDrop')).toBe(0)
    expect(fixture.client.listenerCount('collect')).toBe(0)
  })

  it('returns a typed timeout when an offer is ignored', async () => {
    const fixture = setup()
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
    expect(fixture.activateEntity).toHaveBeenCalledOnce()
    expect(fixture.pathfinder.goto).not.toHaveBeenCalled()
  })
})

describe('barter approach', () => {
  it('safely walks to a selected adult beyond interaction range and pays once', async () => {
    const fixture = setup()
    fixture.piglin.position.x = START_DISTANCE
    expect(barter.preconditions(fixture.ctx, AT)).toEqual([])
    fixture.pathfinder.goto.mockImplementation((goal: object) => {
      fixture.pathfinder.goal = goal
      fixture.bot.entity.position.x = START_DISTANCE - 2
      return Promise.resolve()
    })
    fixture.activateEntity.mockImplementation(() => {
      expect(fixture.bot.entity.position.distanceTo(fixture.piglin.position)).toBeLessThan(TRADE_RANGE)
      expect(fixture.pathfinder.goal).toBeNull()
      fixture.acceptGold()
      setTimeout(() => {
        fixture.drop(15, 'gravel', 2, fixture.piglin.position)
        fixture.collect(15, 2)
      }, ADMIRE_MS)
      return Promise.resolve()
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ADMIRE_MS + 100)
    await expect(pending).resolves.toMatchObject({ ok: true, out: { spent: 1, items: { gravel: 2 } } })
    expect(fixture.pathfinder.goto).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ x: START_DISTANCE, rangeSq: 1 }),
    )
    expect(fixture.pathfinder.setMovements).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ canDig: false, allowParkour: false, scafoldingBlocks: [], maxDropDown: 2 }),
    )
    expect(fixture.pathfinder.movements).toBe(fixture.originalMovement)
    expect(fixture.activateEntity).toHaveBeenCalledExactlyOnceWith(fixture.piglin)
  })

  it('does not walk toward a piglin behind a block', async () => {
    const fixture = setup()
    fixture.piglin.position.x = START_DISTANCE
    fixture.raycast.mockReturnValue({})
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(fixture.pathfinder.goto).not.toHaveBeenCalled()
    expect(fixture.activateEntity).not.toHaveBeenCalled()
  })

  it.each([
    ['wearing gold', 'DANGER'],
    ['the same entity', 'TARGET_GONE'],
    ['within interaction range', 'NO_PATH'],
  ] as const)('rechecks %s before paying after a walk', async (requirement, code) => {
    const fixture = setup()
    fixture.piglin.position.x = START_DISTANCE
    fixture.pathfinder.goto.mockImplementation(() => {
      if (requirement !== 'within interaction range') fixture.bot.entity.position.x = START_DISTANCE - 2
      if (requirement === 'wearing gold') fixture.slots[0] = undefined
      if (requirement === 'the same entity') fixture.bot.entities[PIGLIN_ID] = { ...fixture.piglin }
      return Promise.resolve()
    })
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code })
    expect(fixture.pathfinder.goto).toHaveBeenCalledOnce()
    expect(fixture.activateEntity).not.toHaveBeenCalled()
  })

  it('rechecks armour after aiming even when no walk was needed', async () => {
    const fixture = setup()
    fixture.bot.lookAt.mockImplementation(() => {
      fixture.slots[0] = undefined
      return Promise.resolve()
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.pathfinder.goto).not.toHaveBeenCalled()
    expect(fixture.activateEntity).not.toHaveBeenCalled()
  })

  it.each(['abort', 'timeout'] as const)('releases the safe approach on %s before paying', async (end) => {
    const fixture = setup()
    fixture.piglin.position.x = START_DISTANCE
    fixture.pathfinder.goto.mockImplementation((goal: object) => {
      fixture.pathfinder.goal = goal
      return new Promise<void>(() => undefined)
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(100)
    expect(fixture.pathfinder.goto).toHaveBeenCalledOnce()
    if (end === 'abort') fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS)
    await expect(pending).resolves.toMatchObject({
      ok: false,
      code: end === 'abort' ? 'CANCELLED' : 'TIMEOUT',
    })
    expect(fixture.pathfinder.setGoal).toHaveBeenCalledExactlyOnceWith(null)
    expect(fixture.pathfinder.movements).toBe(fixture.originalMovement)
    expect(fixture.activateEntity).not.toHaveBeenCalled()
  })
})
