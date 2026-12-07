import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { systemClock, type Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { projectPerchedDragonHead } from './dragon-head.js'
import { createDragonFightSkill } from './fight-dragon.js'

type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']

const BODY_ID = 1
const DRAGON_ID = 17
const OTHER_ID = 23
const HEALTH_SLOT = 3

function waitForCleanup() {
  let release: () => void = () => {
    throw new Error('Cleanup latch was not initialized')
  }
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

function entity(id: number, x: number, name = 'ender_dragon'): Entity {
  return {
    id,
    name,
    position: new Vec3(x, 64, 0),
    isValid: true,
    height: 1.8,
    eyeHeight: 1.62,
    metadata: { [HEALTH_SLOT]: 200 },
  } as unknown as Entity
}

function setup(meleePoint?: typeof projectPerchedDragonHead) {
  const events = new EventEmitter()
  const dragon = entity(DRAGON_ID, 2)
  const other = entity(OTHER_ID, 15)
  const entities: Record<number, Entity | undefined> = { [DRAGON_ID]: dragon, [OTHER_ID]: other }
  const bot = Object.assign(events, {
    entity: Object.assign(entity(BODY_ID, 0, 'player'), { onGround: true, velocity: new Vec3(0, 0, 0) }),
    entities,
    game: { dimension: 'the_end' },
    registry: {
      entitiesByName: {
        ender_dragon: { metadataKeys: ['one', 'two', 'three', 'health'] },
        area_effect_cloud: { metadataKeys: ['radius', 'waiting', 'particle'] },
      },
    },
  })
  const ctx = { bot: bot as unknown as Bot, clock: systemClock }
  const state = { phase: 'circling', perched: false }
  const readPhase = vi.fn<(bot: Bot, id: number) => typeof state>(() => state)
  const inspectFooting = vi.fn<
    (_bot: Bot, _from: Position, _to: Position) => 'supported' | 'unknown' | 'unsupported'
  >(() => 'supported')
  const walkStep = vi.fn<
    (ctx: Ctx, from: Position, to: Position, signal: AbortSignal) => Promise<SkillResult<unknown>>
  >((_ctx, _from, to) => {
    bot.entity.position.set(to.x, to.y, to.z)
    return Promise.resolve(succeeded(null, 0))
  })
  const attack = vi.fn<
    (ctx: Ctx, args: { dragonId: number }, signal: AbortSignal) => Promise<SkillResult<unknown>>
  >(() => Promise.resolve(succeeded(null, 0)))
  const skill = createDragonFightSkill({
    readPhase,
    inspectFooting,
    walkStep,
    attack,
    ...(meleePoint && { meleePoint }),
  })
  const controller = new AbortController()
  function remove(target: Entity) {
    events.emit('entityGone', target)
    target.isValid = false
    bot.entities[target.id] = undefined
  }
  function updateHealth(target: Entity, health: number) {
    Object.assign(target.metadata, { [HEALTH_SLOT]: health })
    events.emit('entityUpdate', target)
  }
  return {
    events,
    bot,
    dragon,
    other,
    ctx,
    state,
    attack,
    walkStep,
    inspectFooting,
    skill,
    controller,
    remove,
    updateHealth,
    run: () => skill.run(ctx, {}, controller.signal),
  }
}

describe('fight_dragon encounter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it('accepts empty args and locks attacks to the nearest visible dragon', async () => {
    const fixture = setup()
    expect(fixture.skill.name).toBe('fight_dragon')
    expect(fixture.skill.args.safeParse({}).success).toBe(true)
    expect(fixture.skill.args.safeParse({ id: OTHER_ID }).success).toBe(false)
    fixture.bot.entities[3] = entity(3, 0)
    fixture.bot.entities[3].isValid = false
    const result = fixture.run()
    expect(fixture.attack).toHaveBeenCalledWith(fixture.ctx, { dragonId: DRAGON_ID }, expect.any(AbortSignal))
    fixture.events.emit('entityDead', fixture.other)
    fixture.remove(fixture.other)
    fixture.events.emit('entityDead', fixture.dragon)
    fixture.remove(fixture.dragon)
    await expect(result).resolves.toMatchObject({ ok: true, out: { dragonId: DRAGON_ID } })
    for (const event of ['entityDead', 'entityGone', 'entityUpdate', 'death', 'game', 'end']) {
      expect(fixture.events.listenerCount(event)).toBe(0)
    }
  })

  it('fails when the selected entity unloads even after a different dragon dies', async () => {
    const fixture = setup()
    const result = fixture.run()
    fixture.events.emit('entityDead', fixture.other)
    fixture.remove(fixture.dragon)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('does not accept a replacement entity with the selected ID', async () => {
    const fixture = setup()
    const result = fixture.run()
    const replacement = entity(DRAGON_ID, 2)
    fixture.bot.entities[DRAGON_ID] = replacement
    fixture.events.emit('entityDead', replacement)
    fixture.remove(replacement)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('requires observed zero Health to persist until removal during the death sequence', async () => {
    const fixture = setup()
    const result = fixture.run()
    const settled = vi.fn()
    void result.then(settled)
    fixture.updateHealth(fixture.dragon, 0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(settled).not.toHaveBeenCalled()
    expect(fixture.attack).toHaveBeenCalledTimes(1)
    fixture.remove(fixture.dragon)
    await vi.advanceTimersByTimeAsync(200)
    await expect(result).resolves.toMatchObject({ ok: true, out: { dragonId: DRAGON_ID } })
  })

  it('does not count the temporary zero Health of flight death as final', async () => {
    const fixture = setup()
    const result = fixture.run()
    fixture.updateHealth(fixture.dragon, 0)
    fixture.updateHealth(fixture.dragon, 1)
    fixture.state.phase = 'dying'
    fixture.remove(fixture.dragon)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('does not start outside the End or with no dragon in local range', async () => {
    const fixture = setup()
    fixture.bot.game.dimension = 'overworld'
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    fixture.bot.game.dimension = 'the_end'
    fixture.dragon.position.x = 130
    fixture.other.position.x = 140
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(fixture.attack).not.toHaveBeenCalled()
  })

  it('takes a checked level step during approach and attacks once in perched reach', async () => {
    const fixture = setup()
    fixture.dragon.position.x = 4
    fixture.state.phase = 'approaching'
    const result = fixture.run()
    expect(fixture.inspectFooting).toHaveBeenCalledWith(
      fixture.ctx.bot,
      { x: 0, y: 64, z: 0 },
      { x: 1, y: 64, z: 0 },
    )
    expect(fixture.walkStep).toHaveBeenCalledTimes(1)
    expect(fixture.attack).not.toHaveBeenCalled()
    fixture.state.perched = true
    fixture.state.phase = 'searching'
    await vi.advanceTimersByTimeAsync(250)
    expect(fixture.attack).toHaveBeenCalledTimes(1)
    fixture.events.emit('entityDead', fixture.dragon)
    fixture.remove(fixture.dragon)
    await vi.advanceTimersByTimeAsync(750)
    await expect(result).resolves.toMatchObject({ ok: true })
  })

  it('approaches the perched head and attacks the tracked dragon from eye reach', async () => {
    const fixture = setup(projectPerchedDragonHead)
    fixture.dragon.position.set(3, 67, 6.5)
    fixture.dragon.yaw = Number.NaN
    fixture.state.phase = 'searching'
    fixture.state.perched = true
    const result = fixture.run()
    expect(fixture.walkStep).not.toHaveBeenCalled()
    expect(fixture.attack).not.toHaveBeenCalled()

    fixture.dragon.yaw = Math.PI
    await vi.advanceTimersByTimeAsync(200)
    expect(fixture.walkStep).toHaveBeenCalledWith(
      fixture.ctx,
      { x: 0, y: 64, z: 0 },
      { x: 1, y: 64, z: 0 },
      expect.any(AbortSignal),
    )
    expect(fixture.attack).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(fixture.walkStep).toHaveBeenCalledOnce()
    expect(fixture.attack).toHaveBeenCalledExactlyOnceWith(
      fixture.ctx,
      { dragonId: DRAGON_ID },
      expect.any(AbortSignal),
    )
    fixture.events.emit('entityDead', fixture.dragon)
    fixture.remove(fixture.dragon)
    await vi.advanceTimersByTimeAsync(700)
    await expect(result).resolves.toMatchObject({ ok: true, out: { dragonId: DRAGON_ID } })
  })

  it('takes a supported diagonal toward the dragon when the direct step crosses a gap', async () => {
    const fixture = setup()
    fixture.dragon.position.x = 4
    fixture.state.phase = 'approaching'
    fixture.inspectFooting.mockImplementation((_bot, from, to) =>
      to.z < from.z ? 'supported' : 'unsupported',
    )
    const result = fixture.run()
    const destination = fixture.walkStep.mock.calls[0]?.[2]
    expect(destination).toEqual({ x: Math.SQRT1_2, y: 64, z: -Math.SQRT1_2 })
    expect(fixture.walkStep).toHaveBeenCalledOnce()
    fixture.controller.abort()
    await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it.each(['unknown', 'unsupported'] as const)(
    'refuses a movement segment with %s footing',
    async (footing) => {
      const fixture = setup()
      fixture.dragon.position.x = 4
      fixture.state.phase = 'landing'
      fixture.inspectFooting.mockReturnValue(footing)
      await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
      expect(fixture.walkStep).not.toHaveBeenCalled()
      expect(fixture.attack).not.toHaveBeenCalled()
    },
  )

  it('does not attack or approach while the dragon is breathing', async () => {
    const fixture = setup()
    fixture.state.phase = 'breathing'
    fixture.state.perched = true
    const result = fixture.run()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(fixture.attack).not.toHaveBeenCalled()
    expect(fixture.walkStep).not.toHaveBeenCalled()
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('releases the attack and retreats from observed breath only across verified footing', async () => {
    const fixture = setup()
    const cleanup = waitForCleanup()
    const aborted = vi.fn()
    fixture.attack.mockImplementationOnce(async (_ctx, _args, signal) => {
      signal.addEventListener('abort', aborted, { once: true })
      await cleanup.promise
      return failed('CANCELLED', 'released held controls', 0)
    })
    const result = fixture.run()
    const cloud = entity(34, 2.8, 'area_effect_cloud')
    cloud.height = 0.5
    fixture.bot.entities[cloud.id] = cloud
    Object.assign(cloud.metadata, { 2: { type: 'entity_effect' } })
    fixture.events.emit('entityUpdate', cloud)
    expect(aborted).not.toHaveBeenCalled()

    Object.assign(cloud.metadata, { 2: { type: 'dragon_breath' } })
    fixture.events.emit('entityUpdate', cloud)
    expect(aborted).toHaveBeenCalledOnce()
    expect(fixture.walkStep).not.toHaveBeenCalled()

    fixture.inspectFooting.mockImplementation((_bot, from, to) =>
      to.x < from.x && to.z !== from.z ? 'supported' : 'unsupported',
    )
    fixture.state.phase = 'breathing'
    cleanup.release()
    await vi.advanceTimersByTimeAsync(250)
    const destination = fixture.walkStep.mock.calls[0]?.[2]
    expect(destination).toBeDefined()
    expect(destination?.x).toBeLessThan(0)
    expect(destination?.z).not.toBe(0)
    expect(fixture.attack).toHaveBeenCalledOnce()
    expect(fixture.walkStep).toHaveBeenCalledOnce()

    Object.assign(cloud.metadata, { 0: 5 })
    fixture.inspectFooting.mockReturnValue('unknown')
    fixture.events.emit('entityUpdate', cloud)
    await vi.advanceTimersByTimeAsync(250)
    await expect(result).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
      detail: 'No verified supported retreat from observed dragon breath',
    })
    expect(fixture.walkStep).toHaveBeenCalledOnce()
    expect(fixture.events.listenerCount('physicsTick')).toBe(0)
    expect(fixture.events.listenerCount('entityUpdate')).toBe(0)
  })

  it('resamples phase after a transient attack miss and stops immediately on a refusal', async () => {
    const fixture = setup()
    fixture.attack.mockResolvedValueOnce(failed('TIMEOUT', 'no damage', 0))
    fixture.attack.mockResolvedValueOnce(failed('REFUSED', 'declined', 0))
    const result = fixture.run()
    fixture.state.phase = 'roaring'
    fixture.state.perched = true
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fixture.attack).toHaveBeenCalledTimes(2)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'REFUSED' })
  })

  it('cancels the owned approach when the dragon begins breathing', async () => {
    const fixture = setup()
    const cleanup = waitForCleanup()
    const aborted = vi.fn()
    fixture.dragon.position.x = 4
    fixture.state.phase = 'landing'
    fixture.walkStep.mockImplementation(async (_ctx, _from, _to, signal) => {
      signal.addEventListener('abort', aborted, { once: true })
      await cleanup.promise
      return failed('CANCELLED', 'released walking controls', 0)
    })
    const result = fixture.run()
    fixture.state.phase = 'breathing'
    fixture.state.perched = true
    fixture.events.emit('entityUpdate', fixture.dragon)
    expect(aborted).toHaveBeenCalledOnce()
    fixture.state.phase = 'hovering'
    fixture.state.perched = false
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fixture.attack).not.toHaveBeenCalled()
    cleanup.release()
    await vi.advanceTimersByTimeAsync(250)
    expect(fixture.attack).toHaveBeenCalledTimes(1)
    fixture.events.emit('entityDead', fixture.dragon)
    fixture.remove(fixture.dragon)
    await vi.advanceTimersByTimeAsync(250)
    await expect(result).resolves.toMatchObject({ ok: true })
  })

  it('fails if the participant dies while the verified dragon removal still has action cleanup pending', async () => {
    const fixture = setup()
    const cleanup = waitForCleanup()
    fixture.attack.mockImplementation(async () => {
      await cleanup.promise
      return succeeded(null, 0)
    })
    const result = fixture.run()
    fixture.events.emit('entityDead', fixture.dragon)
    fixture.remove(fixture.dragon)
    fixture.events.emit('death')
    cleanup.release()
    await expect(result).resolves.toMatchObject({ ok: false, code: 'DANGER' })
  })

  it.each(['cancelled', 'timed out', 'participant died'] as const)(
    'waits for the owned action cleanup after the encounter is %s',
    async (stop) => {
      const fixture = setup()
      const cleanup = waitForCleanup()
      const aborted = vi.fn()
      const settled = vi.fn()
      fixture.attack.mockImplementation(async (_ctx, _args, signal) => {
        signal.addEventListener('abort', aborted, { once: true })
        await cleanup.promise
        return failed('CANCELLED', 'released held controls', 0)
      })
      const result = fixture.run()
      void result.then(settled)
      if (stop === 'cancelled') fixture.controller.abort()
      if (stop === 'participant died') fixture.events.emit('death')
      if (stop === 'timed out') await vi.advanceTimersByTimeAsync(600_000)
      expect(aborted).toHaveBeenCalledOnce()
      expect(settled).not.toHaveBeenCalled()
      cleanup.release()
      const code = stop === 'cancelled' ? 'CANCELLED' : stop === 'timed out' ? 'TIMEOUT' : 'DANGER'
      await expect(result).resolves.toMatchObject({ ok: false, code })
    },
  )
})
