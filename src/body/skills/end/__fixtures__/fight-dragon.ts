import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { vi } from 'vitest'
import { succeeded, type SkillResult } from '../../../../contracts/index.js'
import { systemClock, type Position } from '../../../../runtime/index.js'
import type { BodyContext } from '../../../context.js'
import type { projectPerchedDragonHead } from '../dragon-head.js'
import { createDragonFightSkill } from '../fight-dragon.js'

type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']

const BODY_ID = 1
export const DRAGON_ID = 17
export const OTHER_ID = 23
const HEALTH_SLOT = 3

export function waitForCleanup() {
  let release: () => void = () => {
    throw new Error('Cleanup latch was not initialized')
  }
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

export function entity(id: number, x: number, name = 'ender_dragon'): Entity {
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

function createObservedBot() {
  const events = new EventEmitter()
  const dragon = entity(DRAGON_ID, 2)
  const other = entity(OTHER_ID, 15)
  const entities: Record<number, Entity | undefined> = { [DRAGON_ID]: dragon, [OTHER_ID]: other }
  const bot = Object.assign(events, {
    entity: Object.assign(entity(BODY_ID, 0, 'player'), { onGround: true, velocity: new Vec3(0, 0, 0) }),
    health: 20,
    entities,
    game: { dimension: 'the_end' },
    registry: {
      entitiesByName: {
        ender_dragon: { metadataKeys: ['one', 'two', 'three', 'health'] },
        area_effect_cloud: { metadataKeys: ['radius', 'waiting', 'particle'] },
      },
    },
  })
  return { bot, events, dragon, other }
}

function createEncounterActions(bot: Pick<Bot, 'entity'>) {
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
  return { state, readPhase, inspectFooting, walkStep, attack }
}

export function setup(
  meleePoint?: typeof projectPerchedDragonHead,
  recovery?: Parameters<typeof createDragonFightSkill>[0]['recovery'],
) {
  const { bot, events, dragon, other } = createObservedBot()
  const ctx = { bot: bot as unknown as Bot, clock: systemClock }
  const { state, readPhase, inspectFooting, walkStep, attack } = createEncounterActions(bot)
  const skill = createDragonFightSkill({
    readPhase,
    inspectFooting,
    walkStep,
    attack,
    ...(meleePoint && { meleePoint }),
    ...(recovery && { recovery }),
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
