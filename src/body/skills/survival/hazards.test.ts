import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { observeHazard } from './hazards.js'

type Bot = BodyContext['bot']
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }
const LAVA = { name: 'lava', boundingBox: 'empty' }
const START = new Vec3(0.5, 65, 0.5)

function mob(id: number, name: string, x: number) {
  return { id, name, position: new Vec3(x, START.y, START.z), height: 2, isValid: true }
}

function fixture() {
  const entity = { position: START.clone(), velocity: new Vec3(0, 0, 0), height: 1.8, onGround: true }
  const blockAt = vi.fn<(p: Vec3) => typeof AIR | null>((p) => (Math.floor(p.y) < START.y ? STONE : AIR))
  const raycast = vi.fn<Bot['world']['raycast']>().mockReturnValue(null)
  const bot = {
    entity,
    blockAt,
    world: { raycast },
    entities: {} as Record<number, ReturnType<typeof mob>>,
  }
  // Only terrain and client-side entities are needed by the hazard observer.
  return { view: bot as unknown as Bot, bot, entity, blockAt, raycast }
}

describe('observeHazard', () => {
  it('prioritizes lava touching the bot over a visible mob', () => {
    const { view, bot, blockAt } = fixture()
    bot.entities[1] = mob(1, 'zombie', 3)
    blockAt.mockImplementation((p) => (START.floored().equals(p) ? LAVA : STONE))
    expect(observeHazard(view)).toEqual({ kind: 'lava', from: { x: 0.5, y: 65.5, z: 0.5 } })
  })

  it('checks where the current movement leads, before the next point is reached', () => {
    const { view, entity, blockAt } = fixture()
    entity.velocity.x = 0.21
    blockAt.mockImplementation((p) => (p.x === 1 && p.y === 64 ? LAVA : STONE))
    expect(observeHazard(view)).toMatchObject({ kind: 'lava', from: { x: 1.5 } })
  })

  it('distinguishes a visible deep gap from unknown space and a shallow step', () => {
    const { view, entity, blockAt } = fixture()
    entity.velocity.x = 0.21
    blockAt.mockImplementation((p) => (p.x === 1 ? AIR : STONE))
    expect(observeHazard(view)).toMatchObject({ kind: 'drop', from: { x: 1.5 } })
    blockAt.mockImplementation((p) => (p.x === 1 && p.y === 63 ? null : p.x === 1 ? AIR : STONE))
    expect(observeHazard(view)).toBeUndefined()
    blockAt.mockImplementation((p) => (p.x === 1 && p.y > 62 ? AIR : STONE))
    expect(observeHazard(view)).toBeUndefined()
  })

  it('leaves a deep gap to the pathfinder while it walks a route, but never lava (A7)', () => {
    const { view, bot, entity, blockAt } = fixture()
    entity.velocity.x = 0.21
    Object.assign(bot, { pathfinder: { isMoving: () => true } })
    blockAt.mockImplementation((p) => (p.x === 1 ? AIR : STONE))
    expect(observeHazard(view)).toBeUndefined()
    blockAt.mockImplementation((p) => (p.x === 1 && p.y === 64 ? LAVA : STONE))
    expect(observeHazard(view)).toMatchObject({ kind: 'lava' })
  })

  it('requires sight and skips mobs whose hostility depends on the encounter', () => {
    const { view, bot, raycast } = fixture()
    bot.entities[1] = mob(1, 'piglin', 1)
    bot.entities[2] = mob(2, 'zombie', 3)
    bot.entities[3] = mob(3, 'creeper', 4)
    // The observer only uses the presence of a collision, not its hit coordinates or face.
    raycast.mockReturnValueOnce({} as NonNullable<ReturnType<Bot['world']['raycast']>>)
    expect(observeHazard(view)).toMatchObject({ kind: 'mob', from: { x: 4 } })
    expect(raycast).toHaveBeenCalledTimes(2)
  })
})
