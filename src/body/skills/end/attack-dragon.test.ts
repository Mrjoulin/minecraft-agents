import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { createDragonAttackSkill } from './index.js'

const DRAGON_ID = 4
const OTHER_ID = 7
const CIRCLING = 0
const LANDING = 3
const BREATHING = 5
const SEARCHING = 6
const HEALTH_BEFORE = 200
const HEALTH_AFTER = 192
const OBSERVED_DAMAGE_MS = 100
const CLEANUP_MS = 200
const FULL_TEST_BUDGET_MS = 20_000
const MS_PER_SECOND = 1_000
const ARGS = { dragonId: DRAGON_ID }

type Bot = BodyContext['bot']
type Action = Parameters<typeof createDragonAttackSkill>[0]['strike']

function setup(phase: number | undefined = CIRCLING) {
  const targetMetadata: (number | undefined)[] = [phase, HEALTH_BEFORE]
  const target = { id: DRAGON_ID, name: 'ender_dragon', isValid: true, metadata: targetMetadata }
  const other = { id: OTHER_ID, name: 'ender_dragon', isValid: true, metadata: [phase, HEALTH_BEFORE] }
  const entities: Record<number, typeof target | undefined> = { [DRAGON_ID]: target, [OTHER_ID]: other }
  const floor = vi.fn<() => { shapes: number[][] } | null>(() => ({ shapes: [[0, 0, 0, 1, 1, 1]] }))
  const bot = Object.assign(new EventEmitter(), {
    entity: { position: new Vec3(0.5, 65, 0.5) },
    game: { dimension: 'the_end' },
    entities,
    registry: { entitiesByName: { ender_dragon: { metadataKeys: ['phase', 'health'] } } },
    blockAt: floor,
  })
  // The fake covers the client observations used by the dragon attack skill.
  const ctx = { bot: bot as unknown as Bot, clock: systemClock }
  const strike = vi.fn<Action>().mockResolvedValue(succeeded(undefined, 0))
  const shoot = vi.fn<Action>().mockResolvedValue(succeeded(undefined, 0))
  const skill = createDragonAttackSkill({ strike, shoot })
  const controller = new AbortController()
  const run = () => skill.run(ctx, ARGS, controller.signal)
  const update = (entity: typeof target) => bot.emit('entityUpdate', entity)
  const hurt = (entity: typeof target) => {
    entity.metadata[1] = HEALTH_AFTER
    update(entity)
  }
  const disappear = () => {
    bot.emit('entityGone', target)
    target.isValid = false
    entities[DRAGON_ID] = undefined
  }
  return { bot, controller, ctx, disappear, floor, hurt, other, run, shoot, skill, strike, target, update }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('attack_dragon', () => {
  it.each([
    { phase: CIRCLING, mode: 'ranged' as const },
    { phase: SEARCHING, mode: 'melee' as const },
  ])(
    'dispatches one $mode action and reports damage observed on the selected dragon afterward',
    async ({ phase, mode }) => {
      const fixture = setup(phase)
      const selected = mode === 'ranged' ? fixture.shoot : fixture.strike
      const otherAction = mode === 'ranged' ? fixture.strike : fixture.shoot
      selected.mockImplementation((_target, _signal, canRelease) => {
        expect(canRelease()).toBe(true)
        setTimeout(() => {
          fixture.hurt(fixture.target)
        }, OBSERVED_DAMAGE_MS)
        return Promise.resolve(succeeded(undefined, 0))
      })
      const pending = fixture.run()
      await vi.advanceTimersByTimeAsync(OBSERVED_DAMAGE_MS + 100)
      await expect(pending).resolves.toMatchObject({
        ok: true,
        out: { dragonId: DRAGON_ID, mode, damageObserved: true },
      })
      expect(selected).toHaveBeenCalledOnce()
      expect(selected.mock.calls[0]?.[0]).toBe(fixture.target)
      expect(otherAction).not.toHaveBeenCalled()
      expect(fixture.bot.listenerCount('entityUpdate')).toBe(0)
      expect(fixture.bot.listenerCount('entityGone')).toBe(0)
    },
  )

  it.each([LANDING, BREATHING, -1])('does not attack from an unactionable phase (%i)', async (phase) => {
    const fixture = setup(phase)
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.shoot).not.toHaveBeenCalled()
    expect(fixture.strike).not.toHaveBeenCalled()
  })

  it('refuses to engage from unobserved End footing or without a local damage baseline', async () => {
    const unknownFloor = setup()
    unknownFloor.floor.mockReturnValue(null)
    await expect(unknownFloor.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(unknownFloor.shoot).not.toHaveBeenCalled()

    const noBaseline = setup()
    noBaseline.target.metadata[1] = undefined
    await expect(noBaseline.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(noBaseline.shoot).not.toHaveBeenCalled()
  })

  it.each(['footing', 'identity', 'dimension'] as const)(
    'vetoes release after aim when the observed %s changes without an entity event',
    async (changed) => {
      const fixture = setup(SEARCHING)
      const swing = vi.fn()
      fixture.strike.mockImplementation(async (_, __, canRelease) => {
        await Promise.resolve()
        if (changed === 'footing') fixture.floor.mockReturnValue(null)
        if (changed === 'identity') fixture.bot.entities[DRAGON_ID] = { ...fixture.target }
        if (changed === 'dimension') fixture.bot.game.dimension = 'overworld'
        if (!canRelease()) return failed('DANGER', 'Attack stance changed during aim', 0)
        swing()
        return succeeded(undefined, 0)
      })
      await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
      expect(swing).not.toHaveBeenCalled()
    },
  )

  it('does not count another dragon or selected-dragon damage observed before release', async () => {
    const fixture = setup()
    fixture.shoot.mockImplementation(() => {
      fixture.hurt(fixture.target)
      setTimeout(() => {
        fixture.hurt(fixture.other)
      }, OBSERVED_DAMAGE_MS)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(FULL_TEST_BUDGET_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
    expect(fixture.shoot).toHaveBeenCalledOnce()
  })

  it('returns TARGET_GONE if the dragon disappears without damage observed after release', async () => {
    const fixture = setup()
    fixture.shoot.mockImplementation(() => {
      setTimeout(() => {
        fixture.disappear()
      }, OBSERVED_DAMAGE_MS)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(OBSERVED_DAMAGE_MS + 100)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('propagates the delegated failure without trying a different action', async () => {
    const fixture = setup()
    fixture.shoot.mockResolvedValue(failed('NO_MATERIAL', 'No arrows', 0))
    await expect(fixture.run()).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
      detail: 'No arrows',
    })
    expect(fixture.strike).not.toHaveBeenCalled()
  })

  it.each(['phase', 'caller', 'deadline'] as const)(
    'awaits input cleanup on %s cancellation',
    async (cancelledBy) => {
      const fixture = setup()
      const released = vi.fn()
      fixture.shoot.mockImplementation(
        (_, signal) =>
          new Promise((resolve) => {
            signal.addEventListener(
              'abort',
              () => {
                setTimeout(() => {
                  released()
                  resolve(failed('CANCELLED', 'Inputs released', 0))
                }, CLEANUP_MS)
              },
              { once: true },
            )
          }),
      )
      const completed = vi.fn()
      const pending = fixture.run().then((result) => {
        completed()
        return result
      })
      if (cancelledBy === 'phase') {
        fixture.target.metadata[0] = LANDING
        fixture.update(fixture.target)
      } else if (cancelledBy === 'caller') {
        fixture.controller.abort()
      } else {
        const estimate = fixture.skill.estimate?.(fixture.ctx, ARGS)
        if (!estimate) throw new Error('Expected a bounded attack budget')
        await vi.advanceTimersByTimeAsync(estimate.seconds * MS_PER_SECOND)
      }
      await vi.advanceTimersByTimeAsync(0)
      expect(fixture.shoot.mock.calls[0]?.[1].aborted).toBe(true)
      expect(released).not.toHaveBeenCalled()
      expect(completed).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(CLEANUP_MS)
      const code = cancelledBy === 'phase' ? 'DANGER' : cancelledBy === 'caller' ? 'CANCELLED' : 'TIMEOUT'
      await expect(pending).resolves.toMatchObject({ ok: false, code })
      expect(released).toHaveBeenCalledOnce()
      expect(fixture.strike).not.toHaveBeenCalled()
      expect(fixture.bot.listenerCount('entityUpdate')).toBe(0)
      expect(fixture.bot.listenerCount('entityGone')).toBe(0)
    },
  )
})
