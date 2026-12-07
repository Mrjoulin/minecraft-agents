import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { protectEndFromEnderman } from './enderman-defense.js'

type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']

function entity(id: number, name: string, x: number): Entity {
  return { id, name, isValid: true, position: new Vec3(x, 64, 0), onGround: true } as unknown as Entity
}

it('defends only against the observed attacker after the current End action releases its controls', async () => {
  vi.useFakeTimers()
  try {
    const body = Object.assign(entity(1, 'player', 0), { velocity: new Vec3(0, 0, 0) })
    const dragon = entity(2, 'ender_dragon', 5)
    const attacker = entity(3, 'enderman', 2)
    const bystander = entity(4, 'player', 0)
    const shield = { name: 'shield', slot: 9 }
    const offHand = 45
    const slots: (typeof shield | null)[] = []
    slots[shield.slot] = shield
    slots[offHand] = null
    const events = Object.assign(new EventEmitter(), {
      entity: body,
      entities: { 1: body, 2: dragon, 3: attacker, 4: bystander },
      game: { dimension: 'the_end' },
      registry: { entitiesByName: {} },
      pathfinder: { goal: null },
      getControlState: () => false,
      blockAt: ({ y }: Vec3) => ({ name: y === 63 ? 'end_stone' : 'air' }),
      inventory: { items: () => [shield], slots, selectedItem: null },
      currentWindow: null,
      usingHeldItem: false,
      getEquipmentDestSlot: () => offHand,
      equip: vi.fn((item: typeof shield) => {
        slots[offHand] = item
        return Promise.resolve()
      }),
      activateItem: vi.fn(),
      deactivateItem: vi.fn(),
    })
    const ctx = { bot: events as unknown as Bot, clock: systemClock }
    let release: () => void = () => {
      throw new Error('Cleanup latch was not initialized')
    }
    const cleanup = new Promise<void>((resolve) => {
      release = resolve
    })
    const aborted = vi.fn()
    const run = vi.fn<SkillSpec<Ctx, Record<string, never>, string>['run']>()
    run.mockImplementationOnce(async (_ctx, _args, signal) => {
      signal.addEventListener('abort', aborted, { once: true })
      await cleanup
      return failed('CANCELLED', 'released End action input', 0)
    })
    run.mockResolvedValueOnce(succeeded('dragon result', 0))
    const strike = vi.fn(() => Promise.resolve(succeeded({}, 0)))
    const guard = protectEndFromEnderman(
      {
        name: 'fight_dragon',
        description: 'Fight the dragon',
        args: z.strictObject({}),
        preconditions: () => [],
        run,
      },
      () => dragon,
      { inspectFooting: () => 'supported', strike },
    )
    const result = guard.run(ctx, {}, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(0)
    events.emit('entityHurt', bystander, attacker)
    events.emit('entityHurt', body, entity(attacker.id, 'enderman', 2))
    expect(aborted).not.toHaveBeenCalled()

    events.emit('entityHurt', body, attacker)
    expect(aborted).toHaveBeenCalledOnce()
    expect(strike).not.toHaveBeenCalled()
    expect(events.equip).not.toHaveBeenCalled()
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(events.equip).toHaveBeenCalledExactlyOnceWith(shield, 'off-hand')
    expect(events.activateItem).toHaveBeenCalledExactlyOnceWith(true)
    expect(events.deactivateItem).not.toHaveBeenCalled()
    events.emit('entityDead', attacker)
    await vi.advanceTimersByTimeAsync(50)
    await expect(result).resolves.toMatchObject({ ok: true, out: 'dragon result' })
    expect(events.deactivateItem).toHaveBeenCalledOnce()
    expect(strike).toHaveBeenCalledExactlyOnceWith(
      ctx,
      attacker,
      expect.any(AbortSignal),
      expect.any(Function),
    )
    expect(run).toHaveBeenCalledTimes(2)
    expect(events.listenerCount('entityHurt')).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
