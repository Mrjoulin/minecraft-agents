import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { systemClock } from '../runtime/index.js'
import { connectBot } from './connection.js'
import { createBotBody, type BotBody, type HookWorld } from './create-body.js'

vi.mock('./connection.js', () => ({ connectBot: vi.fn() }))

describe('body skill registration', () => {
  it('lets runner wiring distinguish known skills from unregistered names before a call', async () => {
    // The test only instantiates the public handle, so the bot needs no game connection.
    const bot = new EventEmitter() as BotBody['bot']
    vi.mocked(connectBot).mockReturnValue({ bot, ready: Promise.resolve(bot) })
    const handle = createBotBody('RegistryProbe', {
      server: { host: '127.0.0.1', port: 25565, version: '1.21.4' },
      clock: systemClock,
      record: vi.fn(),
    })
    expect(handle.hasSkill('go_to')).toBe(true)
    expect(handle.hasSkill('skill_containing_a_typo')).toBe(false)
    await expect(handle.executeSkill('skill_containing_a_typo', {})).resolves.toMatchObject({
      ok: false,
      detail: 'Unknown skill: skill_containing_a_typo',
    })
  })

  it('registers craft and smelt on the skill port and checks materials before touching the world', async () => {
    const bot = Object.assign(new EventEmitter(), {
      inventory: { items: () => [{ name: 'raw_iron', count: 2 }] },
      registry: { blocksByName: { crafting_table: { id: 1 } } },
      findBlock: () => null,
    }) as unknown as BotBody['bot']
    vi.mocked(connectBot).mockReturnValue({ bot, ready: Promise.resolve(bot) })
    const handle = createBotBody('CraftRegistryProbe', {
      server: { host: '127.0.0.1', port: 25565, version: '1.21.4' },
      clock: systemClock,
      record: vi.fn(),
    })

    const listed = handle.listSkills().map((skill) => skill.name)
    expect(listed).toEqual(expect.arrayContaining(['craft', 'smelt']))
    await expect(handle.executeSkill('smelt', { item: 'iron_ingot', count: 8 })).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
      detail: 'Missing: 6 raw_iron, 1 coal',
    })
    await expect(handle.executeSkill('craft', { item: 'iron_pickaxe', count: 1 })).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
    })
    expect(handle.estimateSkill('smelt', { item: 'iron_ingot', count: 8 })?.seconds).toBeGreaterThan(80)
  })

  it('executes named survival, melee and ranged skills through the body', async () => {
    const bot = Object.assign(new EventEmitter(), { entities: {}, food: 20 }) as BotBody['bot']
    vi.mocked(connectBot).mockReturnValue({ bot, ready: Promise.resolve(bot) })
    const handle = createBotBody('CombatRegistryProbe', {
      server: { host: '127.0.0.1', port: 25565, version: '1.21.4' },
      clock: systemClock,
      record: vi.fn(),
    })

    for (const name of [
      'eat',
      'equip_best',
      'flee',
      'swim_out',
      'sleep',
      'survive_night',
      'fight',
      'retreat',
      'shoot',
    ]) {
      expect(handle.hasSkill(name), name).toBe(true)
    }
    await expect(handle.executeSkill('eat', {})).resolves.toMatchObject({ ok: true, out: { ate: null } })
    await expect(handle.executeSkill('retreat', { id: 17 })).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    await expect(
      handle.executeSkill('shoot', { entityId: 17 }, { signal: AbortSignal.abort() }),
    ).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('executes named End skills through the body skill registry', async () => {
    const bot = Object.assign(new EventEmitter(), {
      entities: {},
      game: { dimension: 'the_end' },
    }) as BotBody['bot']
    const record = vi.fn()
    vi.mocked(connectBot).mockReturnValue({ bot, ready: Promise.resolve(bot) })
    const handle = createBotBody('EndRegistryProbe', {
      server: { host: '127.0.0.1', port: 25565, version: '1.21.4' },
      clock: systemClock,
      record,
    })

    for (const name of ['destroy_crystal', 'attack_dragon', 'fight_dragon']) {
      expect(handle.hasSkill(name)).toBe(true)
    }
    await expect(handle.executeSkill('fight_dragon', {})).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
      detail: 'Missing: visible dragon in the End',
    })
    expect(record).toHaveBeenCalledWith(
      'skill.end',
      expect.objectContaining({ skill: 'fight_dragon', code: 'NO_MATERIAL' }),
    )
  })
})

describe('body persona hooks', () => {
  it('builds the hooks from the finished body and refuses through every skill call', async () => {
    const bot = Object.assign(new EventEmitter(), {
      entities: { 7: { name: 'pig' } },
    }) as unknown as BotBody['bot']
    vi.mocked(connectBot).mockReturnValue({ bot, ready: Promise.resolve(bot) })
    const record = vi.fn()
    const hooks = vi.fn((world: HookWorld) => ({
      beforeSkill: (skill: string) =>
        skill === 'go_to' && world.entityName(7) === 'pig'
          ? { allow: false as const, note: 'not today' }
          : { allow: true as const },
    }))
    const handle = createBotBody('HookProbe', {
      server: { host: '127.0.0.1', port: 25565, version: '1.21.4' },
      clock: systemClock,
      record,
      hooks,
    })

    expect(hooks).toHaveBeenCalledWith(expect.objectContaining({ body: handle.body }))
    // Arguments are validated first, so a refusal needs a well-formed call.
    await expect(handle.executeSkill('go_to', { position: { x: 0, y: 64, z: 0 } })).resolves.toMatchObject({
      ok: false,
      code: 'REFUSED',
      detail: 'not today',
    })
    expect(record).toHaveBeenCalledWith('skill.end', expect.objectContaining({ code: 'REFUSED' }))
  })
})
