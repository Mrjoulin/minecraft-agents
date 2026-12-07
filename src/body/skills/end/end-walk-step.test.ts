import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { succeeded } from '../../../contracts/index.js'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { createEndWalkStep, hasVerifiedEndStepTerrain } from './end-walk-step.js'
import { createDragonFightSkill } from './fight-dragon.js'

type Bot = BodyContext['bot']
type Control = Parameters<Bot['setControlState']>[0]

const START = position(0.5, 64, 0.5)
const END = position(1.5, 64, 0.5)

function setup() {
  const events = new EventEmitter()
  const inputs = new Set<Control>()
  const entity = {
    onGround: true,
    isValid: true,
    height: 1.8,
    pitch: 0,
    velocity: new Vec3(0, 0, 0),
    position: new Vec3(START.x, START.y, START.z),
  }
  const dragon = { id: 17, isValid: true, name: 'ender_dragon', metadata: [], position: new Vec3(7, 64, 0.5) }
  const bot = Object.assign(events, {
    entity,
    entities: { 17: dragon },
    registry: { entitiesByName: {} },
    pathfinder: { goal: null as object | null },
    game: { dimension: 'the_end' },
    look: vi.fn(() => Promise.resolve()),
    getControlState: (key: Control) => inputs.has(key),
    setControlState: vi.fn((key: Control, held: boolean) => {
      if (held) inputs.add(key)
      else inputs.delete(key)
    }),
    blockAt: vi.fn<(point: Vec3) => { name: string } | null>(() => ({ name: 'air' })),
  })
  const inspectFooting = vi.fn<() => 'supported' | 'unknown' | 'unsupported'>(() => 'supported')
  const walk = createEndWalkStep(inspectFooting)
  const controller = new AbortController()

  function tick() {
    // The local physics plugin moves the body, applies floor friction, then publishes physicsTick.
    const velocity = entity.velocity.x + (inputs.has('forward') ? 0.098 : 0)
    entity.position.x += velocity
    entity.velocity.x = velocity * 0.546
    bot.emit('physicsTick')
  }

  return {
    bot,
    inspectFooting,
    controller,
    inputs,
    tick,
    run: () => walk({ bot: bot as unknown as Bot, clock: systemClock }, START, END, controller.signal),
  }
}

describe('observed End step', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('releases its forward input and verifies the actual settled endpoint', async () => {
    const fixture = setup()
    const result = fixture.run()
    const settled = vi.fn()
    void result.then(settled)
    await vi.advanceTimersByTimeAsync(0)
    for (let tick = 0; tick < 5; tick++) fixture.tick()
    expect(fixture.inputs.has('forward')).toBe(false)
    expect(settled).not.toHaveBeenCalled()
    for (let tick = 0; tick < 10 && settled.mock.calls.length === 0; tick++) {
      fixture.tick()
      await vi.advanceTimersByTimeAsync(0)
    }
    const reached = await result
    expect(fixture.bot.look).toHaveBeenCalledWith(-Math.PI / 2, 0, true)
    expect(reached).toMatchObject({
      ok: true,
      out: { position: { x: fixture.bot.entity.position.x, y: START.y, z: START.z } },
    })
    expect(Math.abs(fixture.bot.entity.position.x - END.x)).toBeLessThan(0.2)
    expect(fixture.bot.setControlState.mock.calls).toEqual([
      ['forward', true],
      ['forward', false],
    ])
    for (const event of ['physicsTick', 'blockUpdate', 'chunkColumnUnload', 'death', 'game', 'end']) {
      expect(fixture.bot.listenerCount(event)).toBe(0)
    }
  })

  it('uses the bounded direct step as the encounter default', async () => {
    const fixture = setup()
    const attack = vi.fn(() => Promise.resolve(succeeded(null, 0)))
    const skill = createDragonFightSkill({
      readPhase: () => ({ phase: 'approaching', perched: false }),
      inspectFooting: fixture.inspectFooting,
      attack,
    })
    const ctx = { bot: fixture.bot as unknown as Bot, clock: systemClock }
    const result = skill.run(ctx, {}, fixture.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(attack).not.toHaveBeenCalled()
    expect(fixture.inputs.has('forward')).toBe(true)
    fixture.controller.abort()
    await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(fixture.inputs.has('forward')).toBe(false)
  })

  it('replans the encounter after a retreat is interrupted before the player visibly moves', async () => {
    const fixture = setup()
    Object.assign(fixture.bot.registry.entitiesByName, {
      area_effect_cloud: { metadataKeys: ['radius', 'particle'] },
    })
    Object.assign(fixture.bot.entities, {
      18: {
        id: 18,
        name: 'area_effect_cloud',
        isValid: true,
        height: 0.5,
        position: new Vec3(0, START.y, START.z),
        metadata: [3, { type: 'dragon_breath' }],
      },
    })
    const skill = createDragonFightSkill({
      readPhase: () => ({ phase: 'approaching', perched: false }),
      inspectFooting: fixture.inspectFooting,
      attack: () => Promise.resolve(succeeded(null, 0)),
    })
    const ctx = { bot: fixture.bot as unknown as Bot, clock: systemClock }
    const result = skill.run(ctx, {}, fixture.controller.signal)
    const settled = vi.fn()
    void result.then(settled)
    await vi.advanceTimersByTimeAsync(0)
    expect(fixture.inputs.has('forward')).toBe(true)

    fixture.bot.entity.onGround = false
    fixture.bot.emit('physicsTick')
    expect(fixture.inputs.has('forward')).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(settled).not.toHaveBeenCalled()

    fixture.bot.entity.onGround = true
    fixture.bot.entity.position.y = START.y - 2
    fixture.inputs.add('sneak')
    await vi.advanceTimersByTimeAsync(100)
    expect(fixture.inputs.has('forward')).toBe(false)
    fixture.inputs.delete('sneak')
    await vi.advanceTimersByTimeAsync(300)
    expect(fixture.inputs.has('forward')).toBe(true)
    expect(fixture.bot.look).toHaveBeenCalledTimes(2)
    fixture.controller.abort()
    await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(fixture.inputs.has('forward')).toBe(false)
  })

  it('reserves observed braking support past the requested endpoint', async () => {
    const fixture = setup()
    const inspect = vi.fn((_bot: Bot, _from: ReturnType<typeof position>, to: ReturnType<typeof position>) =>
      to.x > END.x ? 'unsupported' : 'supported',
    )
    const step = createEndWalkStep(inspect)
    const result = step(
      { bot: fixture.bot as unknown as Bot, clock: systemClock },
      START,
      END,
      fixture.controller.signal,
    )
    await expect(result).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(inspect.mock.calls[0]?.[2].x).toBeGreaterThan(END.x)
    expect(fixture.bot.setControlState).not.toHaveBeenCalled()
  })

  it('uses a narrower verified corridor beside a rise and stops outside its bound', async () => {
    const fixture = setup()
    const from = position(-21.4, 62, -15.05)
    const to = position(from.x, from.y, from.z + 1)
    fixture.bot.entity.position.set(from.x, from.y, from.z)
    fixture.bot.blockAt.mockImplementation(({ x, y }) => ({
      name: y < from.y || (x === -21 && y === from.y) ? 'end_stone' : 'air',
    }))
    const bot = fixture.bot as unknown as Bot
    expect(hasVerifiedEndStepTerrain(bot, from, to, fixture.inspectFooting)).toBe(true)
    const step = createEndWalkStep(fixture.inspectFooting)
    const result = step({ bot, clock: systemClock }, from, to, fixture.controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(fixture.inputs.has('forward')).toBe(true)

    fixture.bot.entity.position.x += 0.06
    fixture.bot.emit('physicsTick')
    await expect(result).resolves.toMatchObject({ ok: false, code: 'DANGER', interruptedBy: 'displacement' })
    expect(fixture.inputs.has('forward')).toBe(false)
  })

  it('preserves active input and pathfinder state from another owner', async () => {
    const fixture = setup()
    fixture.inputs.add('sneak')
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.inputs.has('sneak')).toBe(true)
    fixture.inputs.clear()
    const goal = {}
    fixture.bot.pathfinder.goal = goal
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.bot.pathfinder.goal).toBe(goal)
    expect(fixture.bot.setControlState).not.toHaveBeenCalled()
    expect(fixture.bot.look).not.toHaveBeenCalled()
  })

  it.each(['unknown', 'unsupported'] as const)(
    'refuses %s footing before acquiring a control',
    async (footing) => {
      const fixture = setup()
      fixture.inspectFooting.mockReturnValue(footing)
      await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
      expect(fixture.bot.look).not.toHaveBeenCalled()
      expect(fixture.bot.setControlState).not.toHaveBeenCalled()
    },
  )

  it.each([null, { name: 'obsidian' }])('refuses unreadable or obstructed body space (%j)', async (block) => {
    const fixture = setup()
    fixture.bot.blockAt.mockImplementation((point) => (point.y === 65 ? block : { name: 'air' }))
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.bot.setControlState).not.toHaveBeenCalled()
  })

  it.each(['blockUpdate', 'chunkColumnUnload'] as const)(
    'stops when verified footing disappears on %s',
    async (event) => {
      const fixture = setup()
      const result = fixture.run()
      await vi.advanceTimersByTimeAsync(0)
      expect(fixture.inputs.has('forward')).toBe(true)
      fixture.inspectFooting.mockReturnValue('unsupported')
      fixture.bot.emit(event)
      expect(fixture.inputs.has('forward')).toBe(false)
      await expect(result).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    },
  )

  it('stops when the observed position no longer follows the checked segment', async () => {
    const fixture = setup()
    const result = fixture.run()
    await vi.advanceTimersByTimeAsync(0)
    fixture.bot.entity.position.z += 0.6
    fixture.bot.emit('physicsTick')
    expect(fixture.inputs.has('forward')).toBe(false)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'DANGER', interruptedBy: 'displacement' })
  })

  it('times out with input released even when physics stops publishing ticks', async () => {
    const fixture = setup()
    const result = fixture.run()
    await vi.advanceTimersByTimeAsync(0)
    expect(fixture.inputs.has('forward')).toBe(true)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(fixture.inputs.has('forward')).toBe(false)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
  })

  it('cancels the owned control synchronously and preserves other input', async () => {
    const fixture = setup()
    const result = fixture.run()
    await vi.advanceTimersByTimeAsync(0)
    fixture.inputs.add('jump')
    fixture.controller.abort()
    expect(fixture.inputs.has('forward')).toBe(false)
    expect(fixture.inputs.has('jump')).toBe(true)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('rejects concurrent ownership and cannot acquire controls after a cancelled look', async () => {
    const fixture = setup()
    let completeLook: () => void = () => undefined
    fixture.bot.look.mockImplementation(
      () =>
        new Promise((resolve) => {
          completeLook = resolve
        }),
    )
    const result = fixture.run()
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    fixture.controller.abort()
    completeLook()
    await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(fixture.bot.setControlState).not.toHaveBeenCalled()
  })

  it('rejects a stale start and airborne footing without trying to move', async () => {
    const fixture = setup()
    fixture.bot.entity.position.x += 0.5
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    fixture.bot.entity.position.x = START.x
    fixture.bot.entity.onGround = false
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(fixture.bot.setControlState).not.toHaveBeenCalled()
  })

  it('resolves without a late step when forced look never settles', async () => {
    const fixture = setup()
    fixture.bot.look.mockReturnValue(new Promise(() => undefined))
    const result = fixture.run()
    await vi.advanceTimersByTimeAsync(3_000)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
    expect(fixture.bot.setControlState).not.toHaveBeenCalled()
  })
})
