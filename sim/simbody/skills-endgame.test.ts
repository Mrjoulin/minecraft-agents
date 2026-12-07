// Nether, stronghold and End skills: yields, odds, and what each one asks for.
import { describe, expect, it } from 'vitest'
import { callSkill, entityId, items, makeWorld } from './__fixtures__/world-kit.js'

const BLAZE_TRIALS = 250

describe('Nether skills', () => {
  it('barters gold for pearls at the 1.21.4 odds, only with a golden helmet at piglins', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'bastion', inventory: { golden_helmet: 1, gold_ingot: 4000 } },
    ])
    const piglinId = entityId(world, 'Ana', 'piglin')
    expect(piglinId).toBeGreaterThan(0)
    // One call offers one ingot, like the real skill.
    for (let i = 0; i < 4000; i++) await callSkill(world, 'Ana', 'barter', { piglinId })
    const pearls = items(world, 'Ana').ender_pearl ?? 0
    // 4000 ingots x 0.8 adult x 10/459 x 3 pearls on average is about 209.
    expect(pearls).toBeGreaterThan(130)
    expect(pearls).toBeLessThan(300)
    expect(items(world, 'Ana').gold_ingot).toBeUndefined()

    const bare = makeWorld([{ name: 'Bram', place: 'bastion', inventory: { gold_ingot: 5 } }])
    const bramPiglin = entityId(bare, 'Bram', 'piglin')
    expect(await callSkill(bare, 'Bram', 'barter', { piglinId: bramPiglin })).toMatchObject({
      code: 'NO_TOOL',
    })
    const lost = makeWorld([{ name: 'Cleo', inventory: { golden_helmet: 1, gold_ingot: 5 } }])
    expect(await callSkill(lost, 'Cleo', 'barter', { piglinId: bramPiglin })).toMatchObject({
      code: 'TARGET_GONE',
    })
    expect(await callSkill(bare, 'Bram', 'barter', { piglinId: 1 })).toMatchObject({ code: 'NO_TOOL' })
  })

  it('gets rods from about half the individual blaze kills and needs a sword', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'fortress', inventory: { iron_sword: 1 } },
      { name: 'Bram', place: 'fortress' },
    ])
    for (let trial = 0; trial < BLAZE_TRIALS; trial++) {
      const blazeId = entityId(world, 'Ana', 'blaze')
      const result = await callSkill(world, 'Ana', 'kill_blaze', { blazeId })
      expect(result).toMatchObject({ ok: true, out: { blazeId, killed: 1 } })
      if (result.ok) expect([0, 1]).toContain((result.out as { blaze_rod: unknown }).blaze_rod)
    }
    const rods = items(world, 'Ana').blaze_rod ?? 0
    expect(rods).toBeGreaterThan(90)
    expect(rods).toBeLessThan(160)
    expect(world.state().ledger.blaze_rod).toBe(rods)
    expect(
      await callSkill(world, 'Bram', 'kill_blaze', { blazeId: entityId(world, 'Bram', 'blaze') }),
    ).toMatchObject({ code: 'NO_TOOL' })
    expect(await callSkill(world, 'Ana', 'kill_enderman', { count: 1 })).toMatchObject({
      code: 'TARGET_GONE',
    })
  })

  it('does not kill or award rods for an unknown, wrong-kind, or nonlocal entity id', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'fortress', inventory: { iron_sword: 1 } },
      { name: 'Bram', place: 'bastion', inventory: { iron_sword: 1 } },
    ])
    const blazeId = entityId(world, 'Ana', 'blaze')
    const piglinId = entityId(world, 'Bram', 'piglin')
    expect(await callSkill(world, 'Ana', 'kill_blaze', { blazeId: 42 })).toMatchObject({
      code: 'TARGET_GONE',
    })
    expect(await callSkill(world, 'Bram', 'kill_blaze', { blazeId: piglinId })).toMatchObject({
      code: 'TARGET_GONE',
    })
    expect(await callSkill(world, 'Bram', 'kill_blaze', { blazeId })).toMatchObject({ code: 'TARGET_GONE' })
    expect(world.state().ledger.blaze_rod).toBeUndefined()
  })

  it('lights the portal with obsidian or with buckets, once', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'nether_portal_site', inventory: { obsidian: 10, flint_and_steel: 1 } },
      {
        name: 'Bram',
        place: 'nether_portal_site',
        inventory: { water_bucket: 1, lava_bucket: 1, flint_and_steel: 1 },
      },
    ])
    expect(await callSkill(world, 'Bram', 'cast_portal_bucket')).toMatchObject({ ok: true })
    expect(world.state().flags.portalLit).toBe(true)
    expect(items(world, 'Bram')).toEqual({ bucket: 2, flint_and_steel: 1 })
    expect(world.state().ledger.bucket).toBeUndefined()
    expect(await callSkill(world, 'Ana', 'build_portal_obsidian')).toMatchObject({ code: 'TARGET_GONE' })

    const lazy = makeWorld([{ name: 'Cleo', place: 'nether_portal_site', inventory: { obsidian: 4 } }])
    expect(await callSkill(lazy, 'Cleo', 'build_portal_obsidian')).toMatchObject({ code: 'NO_TOOL' })
    const wrong = makeWorld([{ name: 'Dan', inventory: { obsidian: 10, flint_and_steel: 1 } }])
    expect(await callSkill(wrong, 'Dan', 'build_portal_obsidian')).toMatchObject({ code: 'TARGET_GONE' })
  })

  it('finds the fortress only from inside the Nether', async () => {
    const world = makeWorld([{ name: 'Ana' }, { name: 'Bram', place: 'nether_hub' }])
    expect(await callSkill(world, 'Ana', 'find_fortress')).toMatchObject({ code: 'NO_PATH' })
    expect(await callSkill(world, 'Bram', 'find_fortress')).toMatchObject({
      ok: true,
      out: { found: 'fortress' },
    })
    expect(world.state().agents.Bram?.place).toBe('fortress')
  })
})

describe('stronghold', () => {
  it('needs two throws from places 200 blocks apart before it can triangulate', async () => {
    const world = makeWorld([
      { name: 'Ana', inventory: { ender_eye: 6 } },
      { name: 'Bram', place: 'village', inventory: { ender_eye: 6 } },
    ])
    await callSkill(world, 'Ana', 'throw_eye')
    expect(await callSkill(world, 'Ana', 'triangulate')).toMatchObject({ code: 'NO_MATERIAL' })
    await callSkill(world, 'Ana', 'throw_eye')
    expect(await callSkill(world, 'Ana', 'triangulate')).toMatchObject({ code: 'NO_MATERIAL' })
    await callSkill(world, 'Bram', 'throw_eye')
    expect(await callSkill(world, 'Ana', 'triangulate')).toMatchObject({ ok: true })
    expect(world.state().flags.strongholdKnown).toBe(true)
    expect(world.state().discovered).toContain('stronghold')
    expect(await callSkill(world, 'Ana', 'triangulate')).toMatchObject({ code: 'TARGET_GONE' })
  })

  it('loses about one eye in five on a throw', async () => {
    const world = makeWorld([{ name: 'Ana', inventory: { ender_eye: 1000 } }])
    for (let i = 0; i < 200; i++) await callSkill(world, 'Ana', 'throw_eye')
    const lost = 1000 - (items(world, 'Ana').ender_eye ?? 0)
    expect(lost).toBeGreaterThan(20)
    expect(lost).toBeLessThan(60)
  })

  it('fills the frames over several visits and opens the way to the End only when all 12 are full', async () => {
    const world = makeWorld(
      [
        { name: 'Ana', place: 'stronghold', inventory: { ender_eye: 3 } },
        { name: 'Bram', place: 'stronghold', inventory: { ender_eye: 6 } },
      ],
      { flags: { framesPrefilled: 4 } },
    )
    const first = await callSkill(world, 'Ana', 'open_end_portal')
    expect(first).toMatchObject({ ok: false, code: 'NO_MATERIAL' })
    expect(world.state().flags).toMatchObject({ portalRoomFound: true, framesFilled: 7 })
    expect(await callSkill(world, 'Ana', 'use_portal')).toMatchObject({ code: 'NO_PATH' })

    expect(await callSkill(world, 'Bram', 'open_end_portal')).toMatchObject({ ok: true })
    expect(world.state().flags.framesFilled).toBe(12)
    expect(items(world, 'Bram').ender_eye).toBe(1)
    expect(await callSkill(world, 'Ana', 'use_portal')).toMatchObject({
      ok: true,
      out: { place: 'end_island' },
    })
  })
})

describe('the End', () => {
  const END_KIT = { bow: 1, arrow: 100, cobblestone: 45 }

  it('destroys open crystals with arrows and caged ones with blocks, and reports partial progress', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'end_island', inventory: END_KIT },
      { name: 'Bram', place: 'end_island', inventory: { bow: 1, arrow: 6 } },
      { name: 'Cleo', place: 'end_island' },
    ])
    const ids = world
      .bodyFor('Ana')
      .look()
      .entities.filter((e) => e.name === 'end_crystal')
    expect(ids).toHaveLength(10)
    // Six arrows are two to four crystals: Bram breaks open crystals one call at a time until they run out.
    let broken = 0
    for (;;) {
      const result = await callSkill(world, 'Bram', 'destroy_crystal', {
        crystalId: entityId(world, 'Bram', 'end_crystal'),
      })
      if (!result.ok) {
        expect(result).toMatchObject({ code: 'NO_MATERIAL' })
        break
      }
      broken++
    }
    expect(broken).toBeGreaterThanOrEqual(1)
    expect(broken).toBeLessThanOrEqual(3)
    expect(world.state().flags.crystalsLeft).toBe(10 - broken)

    const anyId = { crystalId: entityId(world, 'Cleo', 'end_crystal') }
    expect(await callSkill(world, 'Cleo', 'destroy_crystal', anyId)).toMatchObject({ code: 'NO_TOOL' })
    // A caged crystal (the two lowest ids) needs blocks, not arrows.
    const caged =
      world
        .bodyFor('Ana')
        .look()
        .entities.map((e) => e.id)
        .sort((a, b) => a - b)[0] ?? -1
    expect(await callSkill(world, 'Bram', 'destroy_crystal', { crystalId: caged })).toMatchObject({
      code: 'NO_MATERIAL',
    })
    while (world.state().flags.crystalsLeft > 0) {
      const next = entityId(world, 'Ana', 'end_crystal')
      expect(await callSkill(world, 'Ana', 'destroy_crystal', { crystalId: next })).toMatchObject({
        ok: true,
      })
    }
    expect(items(world, 'Ana').cobblestone).toBe(5)
    expect(await callSkill(world, 'Ana', 'destroy_crystal', { crystalId: 2000 })).toMatchObject({
      code: 'TARGET_GONE',
    })
  })

  it('cannot hurt the dragon while crystals heal it, then kills it perch by perch', async () => {
    const world = makeWorld(
      [{ name: 'Ana', place: 'end_island', inventory: { white_bed: 8, iron_sword: 1, iron_chestplate: 1 } }],
      { flags: { crystalsLeft: 3 } },
    )
    const healed = await callSkill(world, 'Ana', 'fight_dragon')
    expect(healed).toMatchObject({ ok: false, code: 'DANGER' })
    expect(world.state().flags.dragonHealth).toBe(200)

    const killer = makeWorld(
      [{ name: 'Ana', place: 'end_island', inventory: { white_bed: 8, iron_sword: 1, iron_chestplate: 1 } }],
      { flags: { crystalsLeft: 0 } },
    )
    let perches = 0
    while (killer.state().flags.dragonHealth > 0 && perches < 30) {
      perches++
      await callSkill(killer, 'Ana', 'fight_dragon')
    }
    expect(killer.state().flags.dragonHealth).toBe(0)
    expect(perches).toBeLessThan(30)
    expect(await callSkill(killer, 'Ana', 'fight_dragon')).toMatchObject({ code: 'TARGET_GONE' })
    expect(killer.measure().reached.map((m) => m.id)).toContain('M8')
  })

  it('needs a weapon or beds to fight the dragon', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'end_island' }], { flags: { crystalsLeft: 0 } })
    expect(await callSkill(world, 'Ana', 'fight_dragon')).toMatchObject({ code: 'NO_TOOL' })
  })
})
