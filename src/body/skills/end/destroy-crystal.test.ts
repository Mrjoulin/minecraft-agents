import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { createDestroyCrystalSkill } from './index.js'

const TARGET_ID = 4
const OTHER_ID = 7
const TARGET_POS = new Vec3(20.5, 71, 0.5)
const OTHER_POS = new Vec3(24.5, 71, 0.5)
const ARROW_ARRIVAL_MS = 1_000
const SHOT_CLEANUP_MS = 200
const MS_PER_SECOND = 1_000
const UPPER_TEST_BUDGET_MS = 45_000

type Bot = BodyContext['bot']
type TestBlock = Pick<NonNullable<ReturnType<Bot['blockAt']>>, 'name' | 'shapes'>
const AIR: TestBlock = { name: 'air', shapes: [] }
const FLOOR: TestBlock = { name: 'end_stone', shapes: [[0, 0, 0, 1, 1, 1]] }

function setup() {
  const target = { id: TARGET_ID, name: 'end_crystal', isValid: true, position: TARGET_POS.clone() }
  const other = { id: OTHER_ID, name: 'end_crystal', isValid: true, position: OTHER_POS.clone() }
  const entities: Record<number, typeof target | undefined> = { [TARGET_ID]: target, [OTHER_ID]: other }
  const client = new EventEmitter()
  let footing: TestBlock | null = FLOOR
  const blockAt = vi.fn<(p: Vec3) => TestBlock | null>(({ x, y, z }) =>
    x === 0 && y === 64 && z === 0 ? footing : AIR,
  )
  const bot = Object.assign(new EventEmitter(), {
    entities,
    blockAt,
    _client: client,
    game: { dimension: 'the_end' },
    entity: { position: new Vec3(0.5, 65, 0.5), onGround: true },
  })
  // The fake covers only the body observations the crystal skill reads.
  const ctx = { bot: bot as unknown as Bot, clock: systemClock }
  const shoot = vi
    .fn<Parameters<typeof createDestroyCrystalSkill>[0]>()
    .mockResolvedValue(succeeded(undefined, 0))
  const skill = createDestroyCrystalSkill(shoot)
  const controller = new AbortController()
  const run = () => skill.run(ctx, { crystalId: TARGET_ID }, controller.signal)
  const explosion = ({ x, y, z }: Vec3) => client.emit('explosion', { x, y, z })
  function disappear(crystal: typeof target) {
    bot.emit('entityGone', crystal)
    crystal.isValid = false
    entities[crystal.id] = undefined
  }
  const setFooting = (block: TestBlock | null) => {
    footing = block
  }
  return {
    blockAt,
    bot,
    client,
    controller,
    ctx,
    disappear,
    explosion,
    other,
    run,
    setFooting,
    shoot,
    skill,
    target,
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('destroy_crystal', () => {
  it.each([true, false])(
    'confirms target removal and a same-position detonation when removal arrives first: %s',
    async (removeFirst) => {
      const fixture = setup()
      fixture.shoot.mockImplementation(() => {
        setTimeout(() => {
          if (removeFirst) {
            fixture.disappear(fixture.target)
            fixture.explosion(TARGET_POS)
          } else {
            fixture.explosion(TARGET_POS)
            fixture.disappear(fixture.target)
          }
        }, ARROW_ARRIVAL_MS)
        return Promise.resolve(succeeded(undefined, 0))
      })
      const pending = fixture.run()
      await vi.advanceTimersByTimeAsync(ARROW_ARRIVAL_MS + 800)
      await expect(pending).resolves.toMatchObject({ ok: true, out: { crystalId: TARGET_ID, shotsFired: 1 } })
      expect(fixture.shoot.mock.calls[0]?.[0]).toBe(fixture.target)
      expect(fixture.bot.listenerCount('entityGone')).toBe(0)
      expect(fixture.client.listenerCount('explosion')).toBe(0)
    },
  )

  it.each([new Vec3(64.5, 65, 0.5), new Vec3(60.5, 89, 0.5)])(
    'does not fire at a crystal outside the three-dimensional detonation observation range (%s)',
    async (crystalPosition) => {
      const fixture = setup()
      fixture.target.position = crystalPosition
      const pending = fixture.run()
      await vi.advanceTimersByTimeAsync(UPPER_TEST_BUDGET_MS)
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
      expect(fixture.shoot).not.toHaveBeenCalled()
      expect(fixture.skill.preconditions(fixture.ctx, { crystalId: TARGET_ID })).not.toHaveLength(0)
    },
  )

  it('accepts a confirmed detonation just inside the observation range', async () => {
    const fixture = setup()
    const crystalPosition = new Vec3(64.25, 65, 0.5)
    fixture.target.position = crystalPosition
    fixture.shoot.mockImplementationOnce(() => {
      fixture.explosion(crystalPosition)
      fixture.disappear(fixture.target)
      return Promise.resolve(succeeded(undefined, 0))
    })
    expect(fixture.skill.preconditions(fixture.ctx, { crystalId: TARGET_ID })).toHaveLength(0)
    await expect(fixture.run()).resolves.toMatchObject({ ok: true, out: { shotsFired: 1 } })
    expect(fixture.shoot).toHaveBeenCalledOnce()
  })

  it('rechecks the detonation observation range before a retry', async () => {
    const fixture = setup()
    fixture.shoot.mockImplementationOnce(() => {
      fixture.target.position = new Vec3(64.5, 65, 0.5)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(UPPER_TEST_BUDGET_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(fixture.shoot).toHaveBeenCalledOnce()
  })

  it('does not credit a nearby blast and the removal of a different crystal', async () => {
    const fixture = setup()
    fixture.shoot.mockImplementationOnce(() => {
      setTimeout(() => {
        fixture.explosion(TARGET_POS)
        fixture.disappear(fixture.other)
      }, ARROW_ARRIVAL_MS)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(UPPER_TEST_BUDGET_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
    expect(fixture.shoot).toHaveBeenCalledTimes(4)
  })

  it('reports the selected crystal vanishing without its own detonation', async () => {
    const fixture = setup()
    fixture.shoot.mockImplementation(() => {
      setTimeout(() => {
        fixture.disappear(fixture.target)
        fixture.explosion(OTHER_POS)
      }, ARROW_ARRIVAL_MS)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ARROW_ARRIVAL_MS + 1_000)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(fixture.shoot).toHaveBeenCalledOnce()
  })

  it('does not pair a stale detonation with a later tracked removal', async () => {
    const fixture = setup()
    fixture.shoot.mockImplementation(() => {
      setTimeout(() => {
        fixture.explosion(TARGET_POS)
      }, ARROW_ARRIVAL_MS)
      setTimeout(() => {
        fixture.disappear(fixture.target)
      }, ARROW_ARRIVAL_MS + 2_000)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(ARROW_ARRIVAL_MS + 3_000)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('rejects unusable or unobserved openings before invoking the shooter', async () => {
    const cage = setup()
    cage.blockAt.mockImplementation(({ x, y, z }) => ({
      name: x === 22 && y === 71 && z === 0 ? 'iron_bars' : 'air',
      shapes: [],
    }))
    await expect(cage.run()).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(cage.shoot).not.toHaveBeenCalled()

    const unseen = setup()
    unseen.blockAt.mockReturnValue(null)
    await expect(unseen.run()).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(unseen.shoot).not.toHaveBeenCalled()

    const missing = setup()
    missing.disappear(missing.target)
    expect(missing.skill.preconditions(missing.ctx, { crystalId: TARGET_ID })).not.toHaveLength(0)
    await expect(missing.run()).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(missing.shoot).not.toHaveBeenCalled()
  })

  it.each([AIR, null])('refuses to fire from unsupported or unobserved End footing (%j)', async (footing) => {
    const fixture = setup()
    fixture.setFooting(footing)
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(UPPER_TEST_BUDGET_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.shoot).not.toHaveBeenCalled()
  })

  it('waits for verified ground after a brief knockback before taking a shot', async () => {
    const fixture = setup()
    fixture.bot.entity.onGround = false
    fixture.bot.entity.position.y += 0.3
    fixture.shoot.mockImplementation((_target, _signal, canRelease) => {
      expect(canRelease()).toBe(true)
      fixture.explosion(TARGET_POS)
      fixture.disappear(fixture.target)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(250)
    expect(fixture.shoot).not.toHaveBeenCalled()

    fixture.bot.entity.position.y = 65
    fixture.bot.entity.onGround = true
    await vi.advanceTimersByTimeAsync(250)

    await expect(pending).resolves.toMatchObject({ ok: true, out: { crystalId: TARGET_ID, shotsFired: 1 } })
    expect(fixture.shoot).toHaveBeenCalledOnce()
  })

  it('checks the End footing again between attempts', async () => {
    const fixture = setup()
    fixture.shoot.mockImplementationOnce(() => {
      fixture.setFooting(AIR)
      return Promise.resolve(succeeded(undefined, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(UPPER_TEST_BUDGET_MS)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.shoot).toHaveBeenCalledOnce()
  })

  it('propagates a shooter failure without firing again', async () => {
    const fixture = setup()
    fixture.shoot.mockResolvedValue(failed('NO_MATERIAL', 'No arrows', 0))
    await expect(fixture.run()).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
      detail: 'No arrows',
    })
    expect(fixture.shoot).toHaveBeenCalledOnce()
  })

  it.each(['deadline', 'caller'] as const)(
    'waits for shot cleanup after %s cancellation',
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
                  resolve(failed('CANCELLED', 'Shot inputs released', 0))
                }, SHOT_CLEANUP_MS)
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
      if (cancelledBy === 'deadline') {
        const estimate = fixture.skill.estimate?.(fixture.ctx, { crystalId: TARGET_ID })
        if (!estimate) throw new Error('Expected the crystal skill to expose its time budget')
        await vi.advanceTimersByTimeAsync(estimate.seconds * MS_PER_SECOND)
      } else {
        fixture.controller.abort()
        await vi.advanceTimersByTimeAsync(0)
      }

      expect(fixture.shoot.mock.calls[0]?.[1].aborted).toBe(true)
      expect(released).not.toHaveBeenCalled()
      expect(completed).not.toHaveBeenCalled()
      expect(fixture.bot.listenerCount('entityGone')).toBe(1)
      expect(fixture.client.listenerCount('explosion')).toBe(1)

      await vi.advanceTimersByTimeAsync(SHOT_CLEANUP_MS)
      await expect(pending).resolves.toMatchObject({
        ok: false,
        code: cancelledBy === 'deadline' ? 'TIMEOUT' : 'CANCELLED',
      })
      expect(released).toHaveBeenCalledOnce()
      expect(completed).toHaveBeenCalledOnce()
      expect(fixture.bot.listenerCount('entityGone')).toBe(0)
      expect(fixture.client.listenerCount('explosion')).toBe(0)
    },
  )
})
