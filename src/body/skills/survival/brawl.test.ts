import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { brawlSkill } from './brawl.js'

type Bot = BodyContext['bot']

function fixture(options: { mobAt?: number } = {}) {
  const events = new EventEmitter()
  const self = { position: new Vec3(0, 64, 0), height: 1.8 }
  const mob = { id: 3, isValid: true, position: new Vec3(options.mobAt ?? 1, 64, 0), height: 1.9 }
  const entities: Record<number, typeof mob> = { 3: mob }
  const attack = vi.fn(() => {
    // The hit kills the mob a moment later, as the server would tell the client.
    queueMicrotask(() => events.emit('entityDead', mob))
  })
  const bot = Object.assign(events, {
    entity: self,
    entities,
    attack,
    lookAt: vi.fn().mockResolvedValue(undefined),
  })
  let now = 0
  const ctx: BodyContext = {
    bot: bot as unknown as Bot,
    clock: {
      now: () => now,
      sleep: (ms: number) => {
        now += ms
        return Promise.resolve()
      },
    },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  return { ctx, mob, entities, attack }
}

const run = (ctx: BodyContext, id: number) => brawlSkill.run(ctx, { id }, new AbortController().signal)

describe('brawl', () => {
  it('hits a mob in reach until it dies', async () => {
    const f = fixture()
    const result = await run(f.ctx, 3)
    expect(result).toMatchObject({ ok: true, out: { swings: 1 } })
    expect(f.attack).toHaveBeenCalledWith(f.mob)
  })

  it('fails with TARGET_GONE for a mob that is not there', async () => {
    const f = fixture()
    const result = await run(f.ctx, 99)
    expect(result).toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(f.attack).not.toHaveBeenCalled()
  })

  it('is cancelled by its signal', async () => {
    const f = fixture()
    const stop = new AbortController()
    stop.abort()
    const result = await brawlSkill.run(f.ctx, { id: 3 }, stop.signal)
    expect(result).toMatchObject({ ok: false, code: 'CANCELLED' })
  })
})
