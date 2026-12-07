// Skills of the first game phases and the failure paths every skill shares (contract: typed failures).
import { describe, expect, it } from 'vitest'
import { checkEventPayload } from '../../src/contracts/index.js'
import { at, callSkill, chestAt, items, makeWorld } from './__fixtures__/world-kit.js'

const MS = 1000

describe('failure paths', () => {
  it('returns NO_TOOL with the missing tool when the pickaxe is too weak', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'cave_iron', inventory: { wooden_pickaxe: 1 } }])
    const result = await callSkill(world, 'Ana', 'mine_block', { block: 'iron_ore', count: 3 })
    expect(result).toMatchObject({ ok: false, code: 'NO_TOOL' })
    expect(result.ok ? '' : result.detail).toContain('stone_pickaxe')
    expect(items(world, 'Ana')).toEqual({ wooden_pickaxe: 1 })
  })

  it('returns NO_MATERIAL when crafting without the materials', async () => {
    const world = makeWorld(['Ana'])
    const result = await callSkill(world, 'Ana', 'craft', { item: 'stone_pickaxe', count: 1 })
    expect(result).toMatchObject({ ok: false, code: 'NO_MATERIAL' })
  })

  it('cancels a running skill when the signal fires, with no effects and the time that passed', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest' }])
    const controller = new AbortController()
    const pending = world.bodyFor('Ana').call('collect_logs', { count: 60 }, controller.signal)
    await world.advanceBy(10 * MS)
    controller.abort()
    await world.runUntilIdle()
    const result = await pending
    expect(result).toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(result.took).toBeLessThanOrEqual(10 * MS)
    expect(items(world, 'Ana')).toEqual({})
  })

  it('does not start when the signal is already aborted', async () => {
    const world = makeWorld(['Ana'])
    const controller = new AbortController()
    controller.abort()
    const result = await world.bodyFor('Ana').call('eat', {}, controller.signal)
    expect(result).toMatchObject({ ok: false, code: 'CANCELLED', took: 0 })
  })

  it('fails by probability with the skill failure code, repeatably for one seed', async () => {
    const coin = { hunt: { seconds: 20, successRate: 0.5 } }
    const outcomes = async () => {
      const world = makeWorld([{ name: 'Ana', place: 'plains_animals' }], { seed: 4, timings: coin })
      const codes: string[] = []
      for (let i = 0; i < 12; i++) {
        const r = await callSkill(world, 'Ana', 'hunt', { animal: 'cow', count: 1 })
        codes.push(r.ok ? 'ok' : r.code)
      }
      return codes
    }
    const first = await outcomes()
    expect(first).toContain('ok')
    expect(first).toContain('TARGET_GONE')
    expect(await outcomes()).toEqual(first)
  })

  it('always fails with rate 0 and always works with rate 1', async () => {
    const never = makeWorld([{ name: 'Ana', place: 'plains_animals' }], {
      timings: { hunt: { seconds: 5, successRate: 0 } },
    })
    expect((await callSkill(never, 'Ana', 'hunt', { animal: 'pig', count: 2 })).ok).toBe(false)
    const always = makeWorld([{ name: 'Ana', place: 'plains_animals' }])
    expect((await callSkill(always, 'Ana', 'hunt', { animal: 'pig', count: 2 })).ok).toBe(true)
  })

  it('lets a persona hook refuse a skill before it starts', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'plains_animals' }], {
      beforeSkill: (_agent, skill) => (skill === 'hunt' ? { detail: 'I will not kill animals' } : null),
    })
    const result = await callSkill(world, 'Ana', 'hunt', { animal: 'cow', count: 1 })
    expect(result).toMatchObject({ ok: false, code: 'REFUSED', detail: 'I will not kill animals' })
  })

  it('refuses a second call while the agent is busy', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest' }])
    const body = world.bodyFor('Ana')
    const first = body.call('collect_logs', { count: 5 })
    const second = await body.call('collect_logs', { count: 5 })
    expect(second).toMatchObject({ ok: false, code: 'INTERNAL' })
    await world.runUntilIdle()
    expect((await first).ok).toBe(true)
  })

  it('reports bad arguments and unknown skills as typed failures, not exceptions', async () => {
    const world = makeWorld(['Ana'])
    expect(await callSkill(world, 'Ana', 'collect_logs', { count: 'many' })).toMatchObject({
      code: 'INTERNAL',
    })
    expect(await callSkill(world, 'Ana', 'fly', {})).toMatchObject({ code: 'INTERNAL' })
  })

  it('throws for an agent that is not in the world', () => {
    expect(() => makeWorld(['Ana']).bodyFor('Zed')).toThrow(/unknown agent/)
  })
})

describe('events', () => {
  it('records skill.start and skill.end that match the event contracts', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest' }])
    await callSkill(world, 'Ana', 'collect_logs', { count: 3 })
    await callSkill(world, 'Ana', 'craft', { item: 'blaze_rod', count: 1 })
    const events = world.events().filter((e) => e.kind.startsWith('skill.'))
    expect(events.map((e) => e.kind)).toEqual(['skill.start', 'skill.end', 'skill.start', 'skill.end'])
    for (const event of events)
      expect(checkEventPayload(event.kind as 'skill.end', event)).toEqual({ ok: true })
    expect(events[1]).toMatchObject({ agent: 'Ana', skill: 'collect_logs', ok: true, code: null })
    expect(events[3]).toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('forwards every event to the injected record function', async () => {
    const seen: string[] = []
    const world = makeWorld(['Ana'], { record: (kind) => seen.push(kind) })
    await callSkill(world, 'Ana', 'eat')
    expect(seen).toEqual(['skill.start', 'skill.end'])
  })
})

describe('time and concurrency', () => {
  it('moves the clock by the walking distance and the skill overhead', async () => {
    const world = makeWorld(['Ana'])
    const result = await callSkill(world, 'Ana', 'go_to', { position: at('sheep_field') })
    const seconds = Math.hypot(120, 90) / 4 + 2
    expect(result.took / MS).toBeGreaterThan(seconds * 0.8)
    expect(result.took / MS).toBeLessThan(seconds * 1.2)
    expect(world.state().agents.Ana?.place).toBe('sheep_field')
    expect(world.state().timeMs).toBe(result.took)
  })

  it('lets agents work at once: two long jobs take as long as the longer one', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'forest' },
      { name: 'Bram', place: 'forest' },
    ])
    const a = world.bodyFor('Ana').call('collect_logs', { count: 20 })
    const b = world.bodyFor('Bram').call('collect_logs', { count: 20 })
    await world.runUntilIdle()
    const [ra, rb] = await Promise.all([a, b])
    expect(world.state().timeMs).toBe(Math.max(ra.took, rb.took))
    expect(world.state().timeMs).toBeLessThan(ra.took + rb.took)
  })

  it('estimates the duration without running the skill', () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest' }])
    const body = world.bodyFor('Ana')
    expect(body.estimate('collect_logs', { count: 10 })).toEqual({ seconds: 40 })
    expect(body.estimate('collect_logs', { count: 0 })).toBeNull()
    expect(items(world, 'Ana')).toEqual({})
  })
})

describe('movement', () => {
  it('cannot walk to an unknown place, to open ground or through a dark portal', async () => {
    const world = makeWorld(['Ana'])
    expect(await callSkill(world, 'Ana', 'go_to', { position: at('cave_iron') })).toMatchObject({
      code: 'NO_PATH',
    })
    const openGround = { position: { x: 9000, y: 64, z: 9000 } }
    expect(await callSkill(world, 'Ana', 'go_to', openGround)).toMatchObject({ code: 'NO_PATH' })
    expect(await callSkill(world, 'Ana', 'use_portal')).toMatchObject({ code: 'NO_PATH' })
  })

  it('reads a position as a place of the agent dimension: range widens it, a timeout bounds the walk', async () => {
    const world = makeWorld(['Ana'])
    const near = { x: 60 + 30, y: 70, z: -40 } // 30 blocks from the forest centre: outside its radius
    expect(await callSkill(world, 'Ana', 'go_to', { position: near })).toMatchObject({ code: 'NO_PATH' })
    expect(world.state().agents.Ana?.place).toBe('camp')
    const tooSlow = { position: at('forest'), timeoutMs: 1000 }
    expect(await callSkill(world, 'Ana', 'go_to', tooSlow)).toMatchObject({ code: 'TIMEOUT' })
    const widened = await callSkill(world, 'Ana', 'go_to', { position: near, range: 10 })
    expect(widened).toMatchObject({ ok: true, out: { place: 'forest' } })
  })

  it('explore finds a hidden place by name or by what it holds, and makes it a known place', async () => {
    const world = makeWorld(['Ana'])
    const found = await callSkill(world, 'Ana', 'explore', { target: 'diamond_ore' })
    expect(found).toMatchObject({ ok: true, out: { found: 'deep_diamonds' } })
    expect(world.state().discovered).toContain('deep_diamonds')
    expect(world.state().agents.Ana?.place).toBe('deep_diamonds')
    expect(await callSkill(world, 'Ana', 'go_to', { position: at('camp') })).toMatchObject({ ok: true })
    expect(await callSkill(world, 'Ana', 'explore', { target: 'unicorns' })).toMatchObject({
      code: 'TARGET_GONE',
    })
  })

  it('uses a lit portal both ways and records that the way back works', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'nether_portal_site' }], {
      flags: { portalLit: true },
    })
    expect(await callSkill(world, 'Ana', 'use_portal')).toMatchObject({
      ok: true,
      out: { place: 'nether_hub' },
    })
    expect(world.state().flags.portalReturnTested).toBe(false)
    expect(await callSkill(world, 'Ana', 'return_to', { place: 'camp' })).toMatchObject({ ok: true })
    expect(world.state().agents.Ana?.place).toBe('camp')
    expect(world.state().flags.portalReturnTested).toBe(true)
  })

  it('places a block from the inventory where the agent stands', async () => {
    const world = makeWorld([{ name: 'Ana', inventory: { chest: 1 } }])
    await callSkill(world, 'Ana', 'place_block', { item: 'chest' })
    expect(world.state().placed.camp).toEqual({ chest: 1 })
    expect(items(world, 'Ana')).toEqual({})
  })
})

describe('resources and crafting', () => {
  it('chops logs, mines with the right tier and rolls flint out of gravel', async () => {
    const world = makeWorld([
      { name: 'Ana', place: 'cave_iron', inventory: { stone_pickaxe: 1 } },
      { name: 'Bram', place: 'forest' },
    ])
    await callSkill(world, 'Bram', 'collect_logs', { count: 6 })
    expect(items(world, 'Bram').oak_log).toBe(6)
    await callSkill(world, 'Ana', 'branch_mine', { ore: 'iron', count: 4 })
    await callSkill(world, 'Ana', 'mine_block', { block: 'gravel', count: 100 })
    const ana = items(world, 'Ana')
    expect(ana.raw_iron).toBe(4)
    expect((ana.flint ?? 0) + (ana.gravel ?? 0)).toBe(100)
    expect(ana.flint).toBeGreaterThan(0)
    expect(await callSkill(world, 'Ana', 'branch_mine', { ore: 'diamond', count: 1 })).toMatchObject({
      code: 'NO_TOOL',
    })
  })

  it('crafts intermediates and places a table when it needs one', async () => {
    const world = makeWorld([{ name: 'Ana', inventory: { oak_log: 3 } }])
    expect(await callSkill(world, 'Ana', 'craft', { item: 'wooden_pickaxe', count: 1 })).toMatchObject({
      ok: true,
    })
    expect(items(world, 'Ana').wooden_pickaxe).toBe(1)
    expect(world.state().placed.camp).toEqual({ crafting_table: 1 })
    expect(world.state().ledger.wooden_pickaxe).toBe(1)
  })

  it('uses the first recipe of the plain variants: oak planks, cobblestone, white wool', async () => {
    const world = makeWorld([
      { name: 'Ana', inventory: { oak_log: 8, white_wool: 3, cobblestone: 8, crafting_table: 1 } },
    ])
    expect(await callSkill(world, 'Ana', 'craft', { item: 'bed', count: 1 })).toMatchObject({ ok: true })
    expect(await callSkill(world, 'Ana', 'craft', { item: 'furnace', count: 1 })).toMatchObject({ ok: true })
    expect(items(world, 'Ana')).toMatchObject({ white_bed: 1, furnace: 1 })
  })

  it('says why an item cannot be crafted', async () => {
    const world = makeWorld(['Ana'])
    const raw = await callSkill(world, 'Ana', 'craft', { item: 'blaze_rod', count: 1 })
    expect(raw).toMatchObject({ code: 'TARGET_GONE' })
    expect(await callSkill(world, 'Ana', 'craft', { item: 'diamond', count: 1 })).toMatchObject({
      code: 'NO_MATERIAL',
    })
    const bogus = await callSkill(world, 'Ana', 'craft', { item: 'plasma_rifle', count: 1 })
    expect(bogus.ok ? '' : bogus.detail).toContain('not an item')
  })

  it('smelts with a furnace and fuel, and names what is missing', async () => {
    const world = makeWorld([{ name: 'Ana', inventory: { raw_iron: 9, coal: 1, furnace: 1 } }])
    expect(await callSkill(world, 'Ana', 'smelt', { item: 'iron_ingot', count: 9 })).toMatchObject({
      code: 'NO_MATERIAL',
    })
    expect(await callSkill(world, 'Ana', 'smelt', { item: 'iron_ingot', count: 8 })).toMatchObject({
      ok: true,
    })
    expect(items(world, 'Ana')).toEqual({ raw_iron: 1, iron_ingot: 8 })
    expect(await callSkill(world, 'Ana', 'smelt', { item: 'iron_ingot', count: 1 })).toMatchObject({
      code: 'NO_MATERIAL',
    })
    const odd = makeWorld([{ name: 'Bram', inventory: { diamond: 1, coal: 1, furnace: 1 } }])
    expect(await callSkill(odd, 'Bram', 'smelt', { item: 'diamond', count: 1 })).toMatchObject({
      code: 'TARGET_GONE',
    })
  })
})

describe('items, hunger and danger', () => {
  it('deposits and withdraws at a chest and hands items to an agent at the same place', async () => {
    const world = makeWorld([
      { name: 'Ana', inventory: { chest: 1, cobblestone: 10 } },
      { name: 'Bram' },
      { name: 'Cleo', place: 'forest' },
    ])
    expect(await callSkill(world, 'Ana', 'deposit', chestAt('camp', 'cobblestone', 1))).toMatchObject({
      code: 'TARGET_GONE',
    })
    await callSkill(world, 'Ana', 'place_block', { item: 'chest' })
    await callSkill(world, 'Ana', 'deposit', chestAt('camp', 'cobblestone', 6))
    expect(world.state().containers.camp).toEqual({ cobblestone: 6 })
    expect(await callSkill(world, 'Bram', 'withdraw', chestAt('camp', 'iron_ingot', 9))).toMatchObject({
      code: 'NO_MATERIAL',
    })
    // The count is an upper bound: asking for more than the chest holds takes what is there.
    expect(await callSkill(world, 'Bram', 'withdraw', chestAt('camp', 'cobblestone', 2))).toMatchObject({
      ok: true,
      out: { taken: 2 },
    })
    await callSkill(world, 'Ana', 'give', { name: 'Bram', pattern: /^cobble/, count: 3 })
    expect(items(world, 'Bram').cobblestone).toBe(5)
    expect(
      await callSkill(world, 'Ana', 'give', { name: 'Cleo', pattern: 'cobblestone', count: 1 }),
    ).toMatchObject({
      code: 'TARGET_GONE',
    })
    expect(world.state().ledger.cobblestone).toBeUndefined()
  })

  it('eats the best food, refills hunger and fails without food', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest', inventory: { beef: 1, cooked_beef: 1 } }])
    await callSkill(world, 'Ana', 'collect_logs', { count: 250 })
    const hungry = world.state().agents.Ana?.food ?? 20
    expect(hungry).toBeLessThan(20)
    expect(await callSkill(world, 'Ana', 'eat')).toMatchObject({ ok: true, out: { ate: 'cooked_beef' } })
    expect(world.state().agents.Ana?.food).toBeGreaterThan(hungry)
    await callSkill(world, 'Ana', 'eat')
    expect(await callSkill(world, 'Ana', 'eat')).toMatchObject({ code: 'NO_MATERIAL' })
  })

  it('kills an agent that keeps getting hurt: it loses its items and wakes up at camp', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'lava_pool', inventory: { bucket: 1, diamond: 2 } }], {
      timings: { fill_bucket: { seconds: 1, successRate: 0 } },
    })
    for (let i = 0; i < 12 && (world.state().agents.Ana?.deaths ?? 0) === 0; i++) {
      await callSkill(world, 'Ana', 'fill_bucket', { liquid: 'lava' })
    }
    expect(world.state().agents.Ana).toMatchObject({ deaths: 1, place: 'camp', inventory: {}, health: 20 })
    expect(world.events().filter((e) => e.kind === 'death')).toHaveLength(1)
  })

  it('shows an agent only its own surroundings', () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest' }, { name: 'Bram', place: 'forest' }, 'Cleo'])
    const look = world.bodyFor('Ana').look()
    expect(look).toMatchObject({ place: 'forest', agentsHere: ['Bram'], dimension: 'overworld' })
    expect(Object.keys(look).sort()).toEqual(
      [
        'agentsHere',
        'dimension',
        'entities',
        'features',
        'food',
        'health',
        'inventory',
        'knownPlaces',
        'place',
        'positions',
      ].sort(),
    )
    expect(look.knownPlaces).not.toContain('cave_iron')
  })
})
