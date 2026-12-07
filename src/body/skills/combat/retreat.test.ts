import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { createRetreatSkill, type RetreatMovement } from './index.js'

const ID = 7
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }

function fixture(clock = systemClock) {
  const target = { id: ID, isValid: true, position: new Vec3(2, 64, 0) }
  const position = new Vec3(0, 64, 0)
  const blockAt = vi.fn<(p: Vec3) => { name: string; boundingBox: string }>((p) => (p.y === 63 ? STONE : AIR))
  const ctx: BodyContext = {
    // The test double exposes the bot, threat positions, and terrain seen by retreat.
    bot: { entity: { position, onGround: true }, entities: { [ID]: target }, blockAt } as unknown as Bot,
    clock,
    record: (kind, data) => ({ ...data, kind, t: 0 }),
    onPathError: vi.fn(),
  }
  const run = vi.fn<RetreatMovement['run']>()
  return { ctx, target, position, blockAt, run, skill: createRetreatSkill({ run }) }
}

const pretendRefuge = succeeded({ position: { x: -8, y: 64, z: 0 } }, 0)

function immediateClock() {
  let time = 0
  return {
    now: () => time,
    sleep(ms: number) {
      time += ms
      return Promise.resolve()
    },
  }
}

describe('retreat', () => {
  it('updates the chosen threat position before retrying and verifies actual separation', async () => {
    const test = fixture(immediateClock())
    test.run
      .mockImplementationOnce(() => {
        test.position.x = -4
        test.target.position.x = 0.5
        return Promise.resolve(pretendRefuge)
      })
      .mockImplementationOnce(() => {
        test.position.x = -8
        return Promise.resolve(pretendRefuge)
      })

    await expect(test.skill.run(test.ctx, { id: ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { position: { x: -8, y: 64, z: 0 }, distance: 8.5 },
    })
    expect(test.run.mock.calls.map(([, options]) => options.from)).toEqual([
      { x: 2, y: 64, z: 0 },
      { x: 0.5, y: 64, z: 0 },
    ])
  })

  it('does not trust a reported refuge if the body stayed within reach', async () => {
    const test = fixture(immediateClock())
    test.run.mockResolvedValue(pretendRefuge)

    await expect(test.skill.run(test.ctx, { id: ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(test.run).toHaveBeenCalledTimes(2)
  })

  it('does not report success on a hazardous block or when the threat disappears', async () => {
    const hazardous = fixture(immediateClock())
    hazardous.run.mockImplementationOnce(() => {
      hazardous.position.x = -8
      return Promise.resolve(pretendRefuge)
    })
    hazardous.blockAt.mockImplementation((p) => {
      if (p.x < 0 && p.y === 64) return { name: 'lava', boundingBox: 'empty' }
      return p.y === 63 ? STONE : AIR
    })
    await expect(
      hazardous.skill.run(hazardous.ctx, { id: ID }, new AbortController().signal),
    ).resolves.toMatchObject({ ok: false, code: 'DANGER' })

    const missing = fixture(immediateClock())
    missing.run.mockImplementationOnce(() => {
      missing.target.isValid = false
      return Promise.resolve(pretendRefuge)
    })
    await expect(
      missing.skill.run(missing.ctx, { id: ID }, new AbortController().signal),
    ).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('rechecks separation after a short observation window', async () => {
    const clock = immediateClock()
    const test = fixture({
      now: clock.now,
      sleep: (ms) => {
        if (clock.now() === 0) test.target.position.x = -2
        return clock.sleep(ms)
      },
    })
    test.run.mockImplementationOnce(() => {
      test.position.x = -6
      return Promise.resolve(pretendRefuge)
    })
    test.run.mockResolvedValueOnce(failed('NO_PATH', 'No further refuge', 0))

    await expect(test.skill.run(test.ctx, { id: ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_PATH',
    })
    expect(test.run.mock.calls[1]?.[1]).toEqual({ from: { x: -2, y: 64, z: 0 } })
  })

  it('passes cancellation to the movement owner and awaits its cleanup', async () => {
    const test = fixture(immediateClock())
    let release: () => void = () => undefined
    let cancelled = false
    const movement = new Promise<Awaited<ReturnType<RetreatMovement['run']>>>((resolve) => {
      release = () => {
        resolve(failed('CANCELLED', 'Movement released', 0))
      }
    })
    test.run.mockImplementation((_, __, signal) => {
      signal.addEventListener(
        'abort',
        () => {
          cancelled = true
        },
        { once: true },
      )
      return movement
    })
    const controller = new AbortController()
    let settled = false
    const pending = test.skill.run(test.ctx, { id: ID }, controller.signal).then((result) => {
      settled = true
      return result
    })
    try {
      controller.abort()
      await Promise.resolve()
      expect(cancelled).toBe(true)
      expect(settled).toBe(false)
    } finally {
      release()
    }
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('signals the bounded movement deadline without running another escape', async () => {
    vi.useFakeTimers()
    try {
      const test = fixture()
      test.run.mockImplementation(
        (_, __, signal) =>
          new Promise((resolve) => {
            signal.addEventListener(
              'abort',
              () => {
                resolve(failed('CANCELLED', 'Movement released', 0))
              },
              { once: true },
            )
          }),
      )
      const pending = test.skill.run(test.ctx, { id: ID }, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(16_000)
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(test.run).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
