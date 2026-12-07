import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Vec3 } from 'vec3'
import { setup } from './__fixtures__/fight-dragon.js'
import { createDragonFightSkill } from './fight-dragon.js'

describe('fight_dragon footing', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it('rechecks its footing and resumes after being displaced out of a checked approach', async () => {
    const fixture = setup()
    fixture.state.phase = 'approaching'
    fixture.dragon.position.x = 6
    const blockAt = vi.fn(({ y }: { readonly y: number }) => ({ name: y === 63 ? 'end_stone' : 'air' }))
    Object.assign(fixture.bot, { blockAt, pathfinder: { goal: null }, getControlState: () => false })
    fixture.walkStep.mockImplementationOnce(() => {
      fixture.bot.entity.position.x = 0.6
      return Promise.resolve({
        ok: false,
        code: 'DANGER',
        detail: 'Bot left the verified End step',
        interruptedBy: 'displacement',
        took: 150,
      } as const)
    })

    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(500)
    const landing = { x: 0.6, y: 64, z: 0 }
    expect(fixture.inspectFooting).toHaveBeenCalledWith(fixture.ctx.bot, landing, landing)
    expect(blockAt).toHaveBeenCalledWith(expect.objectContaining({ y: 63 }))
    expect(blockAt).toHaveBeenCalledWith(expect.objectContaining({ y: 65 }))
    expect(fixture.walkStep.mock.calls.length).toBeGreaterThan(1)
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('takes a verified lateral step when approaching the perch directly crosses a drop', async () => {
    const fixture = setup()
    fixture.state.phase = 'approaching'
    fixture.dragon.position.x = 6
    fixture.inspectFooting.mockImplementation((_bot, from, to) =>
      to.x === from.x ? 'supported' : 'unsupported',
    )

    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(50)
    expect(fixture.walkStep.mock.calls[0]?.[2]).toMatchObject({ x: 0, y: 64, z: 1 })
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('tries verified terrain travel when the perched head cannot be reached by a level step', async () => {
    const fixture = setup()
    fixture.dragon.position.x = 6
    fixture.inspectFooting.mockImplementation((_bot, from, to) =>
      from.x === to.x && from.z === to.z ? 'supported' : 'unsupported',
    )
    const approachTerrain = vi.fn(() => Promise.resolve(undefined))
    const skill = createDragonFightSkill({
      readPhase: () => ({ phase: 'searching', perched: true }),
      inspectFooting: fixture.inspectFooting,
      attack: fixture.attack,
      walkStep: fixture.walkStep,
      approachTerrain,
    })
    const outcome = skill.run(fixture.ctx, {}, fixture.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(approachTerrain).toHaveBeenCalledWith(fixture.ctx, { x: 6, y: 64, z: 0 }, expect.any(AbortSignal))
    expect(fixture.walkStep).not.toHaveBeenCalled()
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('creates recovery distance instead of drawing a bow beside the dragon at low health', async () => {
    const fixture = setup()
    fixture.bot.health = 6
    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(50)

    expect(fixture.walkStep.mock.calls[0]?.[2].x).toBeLessThan(0)
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('waits for the server to clear a completed meal before starting another item action', async () => {
    const fixture = setup()
    Object.assign(fixture.bot, { version: '1.21.4', usingHeldItem: false })
    Object.assign(fixture.bot.registry.entitiesByName, { player: { metadataKeys: ['living_entity_flags'] } })
    Object.assign(fixture.bot.entity.metadata, { 0: 1 })

    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(50)
    expect(fixture.attack).not.toHaveBeenCalled()

    Object.assign(fixture.bot.entity.metadata, { 0: 0 })
    await vi.advanceTimersByTimeAsync(150)
    expect(fixture.attack).toHaveBeenCalledOnce()
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('cancels food recovery before moving out of an incoming fireball path', async () => {
    const stopEating = vi.fn()
    const recovery = {
      canEat: () => true,
      run: vi.fn(
        (signal: AbortSignal) =>
          new Promise<{ readonly ok: true; readonly out: null; readonly took: number }>((resolve) => {
            signal.addEventListener(
              'abort',
              () => {
                stopEating()
                resolve({ ok: true, out: null, took: 0 })
              },
              { once: true },
            )
          }),
      ),
    }
    const fixture = setup(undefined, recovery)
    fixture.bot.health = 6
    fixture.dragon.position.x = 40
    fixture.other.isValid = false
    Object.assign(fixture.bot, {
      blockAt: ({ y }: { readonly y: number }) => ({ name: y === 63 ? 'end_stone' : 'air' }),
      pathfinder: { goal: null },
      getControlState: () => false,
    })
    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(0)
    expect(recovery.run).toHaveBeenCalledOnce()

    const projectile = {
      isValid: true,
      name: 'dragon_fireball',
      position: new Vec3(0, 64.9, -5),
      velocity: new Vec3(0, 0, 0.6),
    } as unknown as typeof fixture.other
    fixture.bot.entities[35] = projectile
    fixture.events.emit('entityMoved', projectile)
    await vi.advanceTimersByTimeAsync(0)
    expect(stopEating).toHaveBeenCalled()
    expect(fixture.walkStep).toHaveBeenCalled()
    const [release] = stopEating.mock.invocationCallOrder
    const [move] = fixture.walkStep.mock.invocationCallOrder
    expect(release ?? Infinity).toBeLessThan(move ?? -Infinity)
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })
})
