import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { holeDanger } from './hole-safety.js'

const STONE = { name: 'stone', boundingBox: 'block' }
const FEET = new Vec3(0.5, 68, 0.5)

function mob(id: number, name: string, y: number) {
  return { id, name, position: new Vec3(0.5, y, 4.5), height: 2, isValid: true }
}

function fixture(health = 20, dimension = 'overworld') {
  const bot = {
    health,
    game: { dimension },
    entity: { position: FEET.clone(), velocity: new Vec3(0, 0, 0), height: 1.8, onGround: true },
    blockAt: vi.fn(() => STONE),
    world: { raycast: vi.fn().mockReturnValue(null) },
    entities: {} as Record<number, ReturnType<typeof mob>>,
  }
  return { ctx: { bot } as unknown as BodyContext, bot }
}

describe('holeDanger', () => {
  it('is null for an agent sealed in with nothing near', () => {
    expect(holeDanger(fixture().ctx)).toBeNull()
  })

  it('ignores a mob on the ground over the roof', () => {
    const { ctx, bot } = fixture()
    bot.entities[1] = mob(1, 'zombie', 70)
    expect(holeDanger(ctx)).toBeNull()
  })

  it('names a mob at the agent level, which has found a way in', () => {
    const { ctx, bot } = fixture()
    bot.entities[1] = mob(1, 'zombie', 68)
    expect(holeDanger(ctx)).toContain('zombie')
  })

  it('names a mob one block above the feet, still within reach of the tunnel', () => {
    const { ctx, bot } = fixture()
    bot.entities[1] = mob(1, 'skeleton', 69)
    expect(holeDanger(ctx)).toContain('skeleton')
  })

  it('reports death and a wrong dimension', () => {
    expect(holeDanger(fixture(0).ctx)).toContain('dead')
    expect(holeDanger(fixture(20, 'the_nether').ctx)).toContain('the_nether')
  })
})
