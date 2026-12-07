import { Vec3 } from 'vec3'
import { describe, expect, it } from 'vitest'
import { position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { chooseFireballDodge, observeIncomingFireballs } from './dragon-fireball.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']

function fireball(z: number, dz: number) {
  return {
    name: 'dragon_fireball',
    isValid: true,
    position: new Vec3(0, 64.9, z),
    velocity: new Vec3(0, 0, dz),
  } as unknown as Entity
}

describe('incoming dragon fireballs', () => {
  it('finds a verified lateral dodge before the projectile reaches the player', () => {
    const bot = {
      entity: { position: new Vec3(0, 64, 0), height: 1.8 },
      entities: { 1: fireball(-5, 0.6), 2: fireball(5, 0.6), 3: fireball(-30, 0.6) },
    } as unknown as Bot
    const threats = observeIncomingFireballs(bot)
    expect(threats).toHaveLength(1)
    expect(chooseFireballDodge(position(0, 64, 0), threats, ({ x, z }) => x <= 0.5 && z === 0)).toEqual(
      position(-1, 64, 0),
    )
  })
})
