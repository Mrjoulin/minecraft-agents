// SimBody follows the real skills (lane 3 and lane 5 branches): same names, same argument shapes. The
// argument objects below are the ones the real zod schemas accept; the old SimBody shapes must not pass.
import { describe, expect, it } from 'vitest'
import { callSkill, entityId, makeWorld } from './__fixtures__/world-kit.js'
import { SIM_SKILLS } from './skills/index.js'

const HERE = { x: 0, y: 64, z: 0 }

const REAL_SHAPES: readonly (readonly [skill: keyof typeof SIM_SKILLS, args: unknown])[] = [
  ['go_to', { position: HERE }],
  ['go_to', { position: HERE, range: 2, timeoutMs: 5000 }],
  ['collect_logs', { count: 8 }],
  ['collect_logs', { count: 8, options: { anchor: HERE } }],
  ['craft', { item: 'oak_planks', count: 4 }],
  ['smelt', { item: 'iron_ingot', count: 3 }],
  ['deposit', { position: HERE, pattern: 'oak_log', count: 4 }],
  ['withdraw', { position: HERE, pattern: /^oak_/, count: 4 }],
  ['give', { name: 'Bram', pattern: 'bread', count: 1 }],
  ['eat', {}],
  ['equip_best', {}],
  ['place_block', { item: 'chest' }],
  ['place_block', { item: 'chest', position: HERE }],
  ['fight', { id: 1000 }],
  ['shoot', { entityId: 1000 }],
  ['shoot', { position: HERE }],
  ['destroy_crystal', { crystalId: 2009 }],
  ['barter', { piglinId: 1006 }],
  ['kill_blaze', { blazeId: 1004 }],
  ['kill_blaze', { blazeId: 0 }],
  ['find_fortress', {}],
  ['find_fortress', { direction: 'north' }],
  ['build_portal_obsidian', {}],
  ['use_portal', {}],
]

const OLD_SHAPES: readonly (readonly [skill: keyof typeof SIM_SKILLS, args: unknown])[] = [
  ['go_to', { place: 'camp' }],
  ['collect_logs', { n: 8 }],
  ['craft', { item: 'oak_planks', n: 4 }],
  ['craft', { item: 'oak_planks' }],
  ['deposit', { item: 'oak_log', n: 4 }],
  ['give', { agent: 'Bram', item: 'bread', n: 1 }],
  ['fight', { mob: 'zombie' }],
  ['shoot', { target: 'zombie' }],
  ['destroy_crystal', { n: 3 }],
  ['barter', { gold: 4 }],
  ['kill_blaze', { count: 7 }],
  ['kill_blaze', { n: 7 }],
  ['kill_blaze', {}],
  ['kill_blaze', { blazeId: 1004, count: 1 }],
  ['kill_blaze', { blazeId: -1 }],
  ['kill_blaze', { blazeId: 42.5 }],
  ['kill_blaze', { blazeId: '1004' }],
  ['eat', { extra: true }],
  ['place_block', { block: 'chest' }],
  ['find_fortress', { direction: 'up' }],
  ['build_portal_obsidian', { count: 1 }],
  ['use_portal', { portal: 'camp' }],
]

describe('real skill shapes', () => {
  it.each(REAL_SHAPES)('%s accepts the real arguments %j', (skill, args) => {
    expect(SIM_SKILLS[skill].args.safeParse(args).success).toBe(true)
  })

  it.each(OLD_SHAPES)('%s rejects the old SimBody arguments %j', (skill, args) => {
    expect(SIM_SKILLS[skill].args.safeParse(args).success).toBe(false)
  })

  it('smelt burns coal on its own: the item is the product and no fuel is named', async () => {
    const world = makeWorld([{ name: 'Ana', inventory: { beef: 4, coal: 1, furnace: 1 } }])
    const result = await callSkill(world, 'Ana', 'smelt', { item: 'cooked_beef', count: 4 })
    expect(result).toMatchObject({ ok: true, out: { made: 'cooked_beef', smelted: 4 } })
    expect(world.state().agents.Ana?.inventory).toEqual({ cooked_beef: 4 })
  })
})

describe('entities by id', () => {
  const GEAR = { iron_sword: 1, iron_chestplate: 1, bow: 1, arrow: 8 }

  it('lists the mobs of a place with ids that fight and shoot take', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'cave_iron', inventory: GEAR }])
    const look = world.bodyFor('Ana').look()
    expect(look.entities.map((e) => e.name).sort()).toEqual(['skeleton', 'spider', 'zombie'])
    const zombie = entityId(world, 'Ana', 'zombie')
    expect(await callSkill(world, 'Ana', 'fight', { id: zombie })).toMatchObject({ ok: true })
    expect(
      await callSkill(world, 'Ana', 'shoot', { entityId: entityId(world, 'Ana', 'skeleton') }),
    ).toMatchObject({ ok: true })
  })

  it('fails with TARGET_GONE for an id that is not here and shoots a position as a static target', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest', inventory: GEAR }])
    expect(await callSkill(world, 'Ana', 'fight', { id: 1000 })).toMatchObject({ code: 'TARGET_GONE' })
    expect(await callSkill(world, 'Ana', 'fight', { id: 42 })).toMatchObject({ code: 'TARGET_GONE' })
    const target = { x: 60, y: 70, z: -40 }
    expect(await callSkill(world, 'Ana', 'shoot', { position: target })).toMatchObject({ ok: true, out: {} })
    expect(world.state().agents.Ana?.inventory.arrow).toBe(6)
    const far = { x: 500, y: 64, z: 500 }
    expect(await callSkill(world, 'Ana', 'shoot', { position: far })).toMatchObject({ code: 'TARGET_GONE' })
  })

  it('barter offers one ingot to one piglin per call', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'bastion', inventory: { golden_helmet: 1, gold_ingot: 2 } },
    ])
    const piglinId = entityId(world, 'Ana', 'piglin')
    await callSkill(world, 'Ana', 'barter', { piglinId })
    expect(world.state().agents.Ana?.inventory.gold_ingot).toBe(1)
    expect(await callSkill(world, 'Ana', 'barter', { piglinId: 1000 })).toMatchObject({ code: 'TARGET_GONE' })
  })

  it('crystals have ids; the two lowest are caged and need blocks', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'end_island', inventory: { bow: 1, arrow: 50 } }])
    const ids = world
      .bodyFor('Ana')
      .look()
      .entities.map((e) => e.id)
    expect(ids).toHaveLength(10)
    expect(await callSkill(world, 'Ana', 'destroy_crystal', { crystalId: Math.min(...ids) })).toMatchObject({
      code: 'NO_MATERIAL',
    })
    expect(await callSkill(world, 'Ana', 'destroy_crystal', { crystalId: Math.max(...ids) })).toMatchObject({
      ok: true,
      out: { left: 9 },
    })
  })
})

describe('chests and filters', () => {
  it('moves up to count items matching a regular expression, in name order', async () => {
    const world = makeWorld([{ name: 'Ana', inventory: { chest: 1, oak_log: 3, birch_log: 4, stick: 9 } }])
    await callSkill(world, 'Ana', 'place_block', { item: 'chest' })
    const position = world.bodyFor('Ana').look().positions.camp
    const stored = await callSkill(world, 'Ana', 'deposit', { position, pattern: /_log$/, count: 5 })
    expect(stored).toMatchObject({ ok: true, out: { stored: 5 } })
    expect(world.state().containers.camp).toEqual({ birch_log: 4, oak_log: 1 })
    const none = await callSkill(world, 'Ana', 'deposit', { position, pattern: 'diamond', count: 1 })
    expect(none).toMatchObject({ code: 'NO_MATERIAL' })
  })

  it('refuses a chest position that is not where the agent stands', async () => {
    const world = makeWorld([{ name: 'Ana', inventory: { chest: 1, oak_log: 3 } }])
    await callSkill(world, 'Ana', 'place_block', { item: 'chest' })
    const farAway = { x: 400, y: 64, z: 400 }
    const result = await callSkill(world, 'Ana', 'deposit', {
      position: farAway,
      pattern: 'oak_log',
      count: 1,
    })
    expect(result).toMatchObject({ code: 'TARGET_GONE' })
  })
})
