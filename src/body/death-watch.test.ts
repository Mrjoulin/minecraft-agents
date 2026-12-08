import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from 'mineflayer'
import { watchDeaths } from './death-watch.js'

function mob(name: string, x: number, type = 'hostile') {
  return { name, type, position: new Vec3(x, 64, 0), isValid: true }
}

function fixture() {
  const events = new EventEmitter()
  const entity = { position: new Vec3(0, 64, 0), onGround: true, metadata: [] }
  const entities: Record<number, ReturnType<typeof mob> | typeof entity> = {}
  const bot = Object.assign(events, {
    entity,
    entities,
    blockAt: vi.fn().mockReturnValue({ name: 'air' }),
    health: 20,
    food: 20,
    oxygenLevel: 20,
  })
  bot.entities[0] = entity
  let now = 1_000
  const clock = { now: () => now, sleep: vi.fn() }
  const onDeath = vi.fn<(cause: string) => void>()
  watchDeaths(bot as unknown as Bot, clock, onDeath)
  return {
    bot,
    entity,
    onDeath,
    advance: (ms: number) => {
      now += ms
    },
    damage: (health: number) => {
      bot.health = health
      events.emit('health')
    },
    die: () => events.emit('death'),
  }
}

describe('watchDeaths', () => {
  it('names the skeleton that was in sight at the last damage', () => {
    const f = fixture()
    f.bot.entities[5] = mob('skeleton', 14)
    f.bot.entities[6] = mob('arrow', 3, 'projectile')
    f.damage(4)
    f.advance(300)
    f.damage(0)
    f.die()
    expect(f.onDeath).toHaveBeenCalledExactlyOnceWith('skeleton shot from 14 blocks')
  })

  it('reports each death with what was seen before it, not an old death', () => {
    const f = fixture()
    f.bot.entities[5] = mob('zombie', 1)
    f.damage(0)
    f.die()
    f.bot.health = 20
    f.advance(60_000)
    f.die()
    expect(f.onDeath.mock.calls.map(([cause]) => cause)).toEqual(['zombie at 1 blocks', 'unknown'])
  })

  it('tells lava, a fall and starvation apart', () => {
    const lava = fixture()
    lava.bot.blockAt.mockReturnValue({ name: 'lava' })
    lava.damage(0)
    lava.die()
    expect(lava.onDeath).toHaveBeenCalledWith('lava')

    const fall = fixture()
    fall.entity.onGround = false
    fall.entity.position = new Vec3(0, 80, 0)
    fall.bot.emit('physicsTick')
    fall.entity.position = new Vec3(0, 64, 0)
    fall.entity.onGround = true
    fall.bot.emit('physicsTick')
    fall.damage(0)
    fall.die()
    expect(fall.onDeath).toHaveBeenCalledWith('fall of 16 blocks')

    const hunger = fixture()
    hunger.bot.food = 0
    hunger.damage(0)
    hunger.die()
    expect(hunger.onDeath).toHaveBeenCalledWith('starvation')
  })
})
