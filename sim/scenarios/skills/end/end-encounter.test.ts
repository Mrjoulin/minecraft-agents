import { describe, expect, it, vi } from 'vitest'
import type { Body } from '../../../../src/contracts/index.js'
import { position, type Position } from '../../../../src/runtime/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import crystalScenario, { act as destroyCrystals } from './destroy-crystals.js'
import dragonScenario, { act as fightDragon } from './dragon-from-end-arrival.js'

const CRYSTAL_ID = 17
const CASES = [
  { name: 'Breaker', scenario: crystalScenario, act: destroyCrystals },
  { name: 'Slayer', scenario: dragonScenario, act: fightDragon },
] as const

type Case = (typeof CASES)[number]
interface State {
  crystals: number
  boss: number
  inEnd: boolean
  arenaLoaded: boolean
  deaths?: number
  missingParticipant?: boolean
  invalidReply?: 'dimension' | 'crystals' | 'boss' | 'deaths'
}

function setup({ name }: Case) {
  const state: State = { crystals: 1, boss: 200, inEnd: true, arenaLoaded: true }
  const count = (value: number) => (value === 0 ? 'Test failed' : `Test passed, count: ${value}`)
  const query = vi.fn<SkillScenarioContext['rcon']['query']>((command) => {
    if (command.includes('run time query gametime')) {
      if (!command.includes('unless entity'))
        return Promise.resolve(state.arenaLoaded ? 'The time is 1234' : '')
      const targetPresent = command.includes('minecraft:end_crystal') ? state.crystals > 0 : state.boss >= 0
      return Promise.resolve(state.arenaLoaded && !targetPresent ? 'The time is 1234' : 'Test failed')
    }
    if (command.includes('if dimension')) {
      if (state.invalidReply === 'dimension') return Promise.resolve('???')
      if (state.missingParticipant) return Promise.resolve('')
      return Promise.resolve(state.inEnd ? 'Test passed' : 'Test failed')
    }
    if (command.startsWith('scoreboard players get')) {
      if (state.invalidReply === 'deaths') return Promise.resolve('Unknown scoreboard objective')
      return Promise.resolve(
        state.deaths === undefined
          ? `Can't get value of deaths for ${name}; none is set`
          : `${name} has ${state.deaths} [deaths]`,
      )
    }
    if (command.includes('data get entity')) {
      if (state.invalidReply === 'boss') return Promise.resolve('???')
      return Promise.resolve(
        state.boss < 0
          ? 'No entity was found'
          : `Ender Dragon has the following entity data: ${state.boss}.0f`,
      )
    }
    if (command.includes('if entity') && command.includes('minecraft:end_crystal')) {
      return Promise.resolve(
        state.invalidReply === 'crystals' ? 'Unknown or incomplete command' : count(state.crystals),
      )
    }
    if (command.includes('if entity') && command.includes('minecraft:ender_dragon'))
      return Promise.resolve(state.invalidReply === 'boss' ? '???' : count(state.boss >= 0 ? 1 : 0))
    if (command.startsWith(`give ${name} minecraft:barrier`)) return Promise.resolve('Gave 1 [Barrier]')
    return Promise.reject(new Error(`Unexpected command: ${command}`))
  })
  const invokeSkill = vi.fn<SkillScenarioContext['invokeSkill']>((_agent, skill) => {
    if (skill === 'destroy_crystal') state.crystals = 0
    if (skill === 'fight_dragon') state.boss = -1
    return Promise.resolve({ ok: true, out: null, took: 0 })
  })
  const nearestEntity = vi.fn<Body['nearestEntity']>(() => ({
    id: CRYSTAL_ID,
    name: 'end_crystal',
    position: position(12, 72, 0),
  }))
  const bodyPosition = vi.fn<Body['position']>(() => position(12.5, 65, 0.5))
  const isBuilt = vi.fn<Body['isBuilt']>(
    (at, pattern) => pattern?.test(at.y === 64 ? 'end_stone' : 'air') ?? false,
  )
  const body = { nearestEntity, isBuilt, position: bodyPosition, count: () => 128 } as unknown as Body
  const controller = new AbortController()
  let time = 0
  const sleep = vi.fn((ms: number) => {
    time += ms
    return Promise.resolve()
  })
  const ctx: SkillScenarioContext = {
    agents: { [name]: body },
    names: [name],
    rcon: { query, run: vi.fn(), ready: () => Promise.resolve(), close: () => Promise.resolve() },
    clock: { now: () => time, sleep },
    record: vi.fn(),
    signal: controller.signal,
    invokeSkill,
  }
  const awarded = () => query.mock.calls.some(([command]) => command === `give ${name} minecraft:barrier 1`)
  return { awarded, bodyPosition, controller, ctx, invokeSkill, isBuilt, nearestEntity, query, sleep, state }
}

describe.each(CASES)('$scenario.id encounter checks', (definition) => {
  it('awards only after actual checks and chooses a locally visible crystal', async () => {
    const fixture = setup(definition)
    fixture.state.deaths = 0
    await definition.act(fixture.ctx)
    expect(fixture.nearestEntity).toHaveBeenCalledWith(['end_crystal'], expect.any(Number))
    expect(fixture.invokeSkill).toHaveBeenNthCalledWith(1, definition.name, 'destroy_crystal', {
      crystalId: CRYSTAL_ID,
    })
    if (definition.name === 'Slayer')
      expect(fixture.invokeSkill).toHaveBeenNthCalledWith(2, definition.name, 'fight_dragon')
    else expect(fixture.invokeSkill).toHaveBeenCalledTimes(1)
    expect(fixture.awarded()).toBe(true)
    const queries = fixture.query.mock.calls.map(([command]) => command)
    expect(
      queries.some(
        (command) => command.includes('execute in minecraft:the_end') && command.includes('if loaded'),
      ),
    ).toBe(true)
  })

  it.each([{ crystals: 0 }, { boss: -1 }, { boss: 0 }])(
    'rejects a missing or dead initial target (%j)',
    async (missing) => {
      const fixture = setup(definition)
      Object.assign(fixture.state, missing)
      await expect(definition.act(fixture.ctx)).rejects.toThrow(/initial|start|living/i)
      expect(fixture.invokeSkill).not.toHaveBeenCalled()
      expect(fixture.awarded()).toBe(false)
    },
  )

  it.each(['dimension', 'crystals', 'boss', 'deaths'] as const)(
    'rejects unreadable %s evidence',
    async (invalidReply) => {
      const fixture = setup(definition)
      fixture.state.invalidReply = invalidReply
      await expect(definition.act(fixture.ctx)).rejects.toThrow(/reply/i)
      expect(fixture.invokeSkill).not.toHaveBeenCalled()
      expect(fixture.awarded()).toBe(false)
    },
  )

  it.each([false, true])(
    'does not act when the participant is outside the End or missing (%s)',
    async (missing) => {
      const fixture = setup(definition)
      fixture.state.inEnd = false
      fixture.state.missingParticipant = missing
      await definition.act(fixture.ctx)
      expect(fixture.invokeSkill).not.toHaveBeenCalled()
      expect(fixture.awarded()).toBe(false)
    },
  )

  it.each([{ deaths: 1 }, { inEnd: false }])(
    'does not award completion if the participant dies or leaves the End (%j)',
    async (failure) => {
      const fixture = setup(definition)
      fixture.invokeSkill.mockImplementation((_agent, skill) => {
        if (skill === 'destroy_crystal') fixture.state.crystals = 0
        if (skill === 'fight_dragon') fixture.state.boss = -1
        if (definition.name === 'Breaker' || skill === 'fight_dragon') Object.assign(fixture.state, failure)
        return Promise.resolve({ ok: true, out: null, took: 0 })
      })
      await definition.act(fixture.ctx)
      expect(fixture.awarded()).toBe(false)
    },
  )

  it('stops without awarding when the run is aborted during a crystal call', async () => {
    const fixture = setup(definition)
    fixture.invokeSkill.mockImplementation(() => {
      fixture.state.crystals = 0
      fixture.controller.abort()
      return Promise.resolve({ ok: true, out: null, took: 0 })
    })
    await definition.act(fixture.ctx)
    expect(fixture.invokeSkill).toHaveBeenCalledTimes(1)
    expect(fixture.awarded()).toBe(false)
  })

  it('cannot award absence when the arena is no longer loaded', async () => {
    const fixture = setup(definition)
    fixture.invokeSkill.mockImplementation((_agent, skill) => {
      if (skill === 'destroy_crystal') fixture.state.crystals = 0
      fixture.state.arenaLoaded = false
      return Promise.resolve({ ok: true, out: null, took: 0 })
    })
    await expect(definition.act(fixture.ctx)).rejects.toThrow(/reply|arena/i)
    expect(fixture.awarded()).toBe(false)
  })

  it('does not pass the predicate on a marker and death in the same poll', () => {
    expect(
      definition.scenario.success({
        gameMinutes: 0,
        reached: () => false,
        team: { count: () => 1, deaths: 1 },
      }),
    ).toBe(false)
  })
})

it('crosses only the observed void from the original End arrival before fighting', async () => {
  const fixture = setup(CASES[1])
  let feet = position(100.5, 49, 0.5)
  let bridged = false
  fixture.bodyPosition.mockImplementation(() => feet)
  fixture.isBuilt.mockImplementation(({ x, y }, pattern) => {
    const floor = x >= 98 ? 'obsidian' : x <= 74 ? 'end_stone' : bridged ? 'cobblestone' : 'air'
    return pattern?.test(y === 48 ? floor : 'air') ?? false
  })
  const invoke = fixture.invokeSkill.getMockImplementation()
  if (!invoke) throw new Error('Missing fixture skill invoker')
  fixture.invokeSkill.mockImplementation((name, skill, args) => {
    if (skill === 'go_to') {
      const { x, y, z } = (args as { position: Position }).position
      feet = position(x + 0.5, y, z + 0.5)
    } else if (skill === 'bridge') {
      bridged = true
      feet = position(75.5, 49, 0.5)
      return Promise.resolve({ ok: true, out: { placed: 23, end: feet }, took: 0 })
    } else return invoke(name, skill, args)
    return Promise.resolve({ ok: true, out: true, took: 0 })
  })

  await fightDragon(fixture.ctx)

  expect(fixture.invokeSkill.mock.calls).toEqual([
    ['Slayer', 'go_to', { position: position(98, 49, 0), range: 0 }],
    ['Slayer', 'bridge', { direction: 'west', lengthBlocks: 23 }],
    ['Slayer', 'go_to', { position: position(74, 49, 0), range: 0 }],
    ['Slayer', 'destroy_crystal', { crystalId: CRYSTAL_ID }],
    ['Slayer', 'go_to', { position: position(16, 49, 0), range: 0 }],
    ['Slayer', 'fight_dragon'],
  ])
  expect(fixture.awarded()).toBe(true)
})

it('waits for the loaded End arena and its restored dragon before starting the encounter', async () => {
  const fixture = setup(CASES[1])
  fixture.state.arenaLoaded = false
  fixture.state.boss = -1
  fixture.sleep
    .mockImplementationOnce(() => {
      expect(fixture.invokeSkill).not.toHaveBeenCalled()
      fixture.state.arenaLoaded = true
      return Promise.resolve()
    })
    .mockImplementationOnce(() => {
      expect(fixture.invokeSkill).not.toHaveBeenCalled()
      fixture.state.boss = 200
      return Promise.resolve()
    })

  await fightDragon(fixture.ctx)

  const ticket = 'execute in minecraft:the_end run forceload add -48 -48 47 47'
  expect(crystalScenario.setup).toContain(ticket)
  expect(dragonScenario.setup).toContain(ticket)
  expect(fixture.sleep).toHaveBeenCalledTimes(2)
  expect(fixture.awarded()).toBe(true)
})

it('ends the scenario cleanly when no crystal viewpoint is supported by observed terrain', async () => {
  const fixture = setup(CASES[1])
  fixture.nearestEntity.mockReturnValue(null)
  fixture.isBuilt.mockImplementation(({ x, y, z }, pattern) => {
    if (x !== 12 || z !== 0) return false
    return pattern?.test(y === 64 ? 'end_stone' : 'air') ?? false
  })
  await expect(fightDragon(fixture.ctx)).resolves.toBeUndefined()
  expect(fixture.invokeSkill).not.toHaveBeenCalled()
  expect(fixture.awarded()).toBe(false)
})

it('moves onto verified island terrain when crystal sight or access is blocked', async () => {
  const fixture = setup(CASES[1])
  let feet = position(74.5, 49, 0.5)
  fixture.bodyPosition.mockImplementation(() => feet)
  fixture.isBuilt.mockImplementation(({ x, y, z }, pattern) => {
    if (z !== 0 || (x !== 74 && x !== 66 && x !== 58)) return false
    return pattern?.test(y === (x === 74 ? 48 : 56) ? 'end_stone' : 'air') ?? false
  })
  fixture.nearestEntity.mockReturnValueOnce(null)
  fixture.invokeSkill
    .mockImplementationOnce(() => {
      feet = position(66.5, 57, 0.5)
      return Promise.resolve({ ok: true, out: { position: feet, reached: true }, took: 0 })
    })
    .mockResolvedValueOnce({
      ok: false,
      code: 'NO_PATH',
      detail: 'No reachable crystal firing stance',
      took: 3,
    })
    .mockImplementationOnce(() => {
      feet = position(58.5, 57, 0.5)
      fixture.nearestEntity.mockReturnValue({
        id: CRYSTAL_ID + 1,
        name: 'end_crystal',
        position: position(12, 72, 0),
      })
      return Promise.resolve({ ok: true, out: { position: feet, reached: true }, took: 0 })
    })

  await fightDragon(fixture.ctx)

  expect(fixture.invokeSkill.mock.calls).toEqual([
    ['Slayer', 'go_to', { position: position(66, 57, 0), range: 0 }],
    ['Slayer', 'destroy_crystal', { crystalId: CRYSTAL_ID }],
    ['Slayer', 'go_to', { position: position(58, 57, 0), range: 0 }],
    ['Slayer', 'destroy_crystal', { crystalId: CRYSTAL_ID + 1 }],
    ['Slayer', 'fight_dragon'],
  ])
  expect(fixture.awarded()).toBe(true)
})

it('skips a blocked view during the arena sweep after a crystal timeout', async () => {
  const fixture = setup(CASES[1])
  let feet = position(-2.5, 62, 3.5)
  fixture.bodyPosition.mockImplementation(() => feet)
  fixture.isBuilt.mockImplementation(({ x, y, z }, pattern) => {
    const observed = (x === -3 && z === 3) || (z === -16 && (x === 0 || x === -16)) || (x === -16 && z === 0)
    return observed && (pattern?.test(y === 61 ? 'end_stone' : 'air') ?? false)
  })
  fixture.invokeSkill
    .mockResolvedValueOnce({ ok: false, code: 'TIMEOUT', detail: 'Crystal call timed out', took: 0 })
    .mockResolvedValueOnce({ ok: false, code: 'NO_PATH', detail: 'Walk interrupted by fireball', took: 0 })
    .mockImplementationOnce(() => {
      feet = position(-15.5, 62, -15.5)
      return Promise.resolve({ ok: true, out: true, took: 0 })
    })

  await fightDragon(fixture.ctx)

  expect(fixture.invokeSkill.mock.calls).toEqual([
    ['Slayer', 'destroy_crystal', { crystalId: CRYSTAL_ID }],
    ['Slayer', 'go_to', { position: position(0, 62, -16), range: 0 }],
    ['Slayer', 'go_to', { position: position(-16, 62, -16), range: 0 }],
    ['Slayer', 'destroy_crystal', { crystalId: CRYSTAL_ID }],
    ['Slayer', 'fight_dragon'],
  ])
  expect(fixture.awarded()).toBe(true)
})

it('stops sending crystal calls when the bot cannot get to safety', async () => {
  const fixture = setup(CASES[1])
  fixture.invokeSkill.mockResolvedValue({
    ok: false,
    code: 'DANGER',
    detail: 'No verified supported retreat from observed dragon breath',
    took: 0,
  })

  await fightDragon(fixture.ctx)
  expect(fixture.invokeSkill).toHaveBeenCalledTimes(1)
  expect(fixture.awarded()).toBe(false)
})

it('checks for a clear arrow from an outer view when the crystal stays out of direct sight', async () => {
  const fixture = setup(CASES[1])
  let feet = position(16.5, 61, -15.5)
  fixture.bodyPosition.mockImplementation(() => feet)
  fixture.nearestEntity.mockReturnValue(null)
  fixture.isBuilt.mockImplementation(({ x, y, z }, pattern) => {
    const observed = (x === 16 && z === -16) || (x === 0 && z === -32)
    return observed && (pattern?.test(y === 60 ? 'end_stone' : 'air') ?? false)
  })
  fixture.invokeSkill.mockImplementationOnce(() => {
    feet = position(0.5, 61, -31.5)
    return Promise.resolve({ ok: true, out: true, took: 0 })
  })

  await fightDragon(fixture.ctx)
  expect(fixture.invokeSkill.mock.calls).toEqual([
    ['Slayer', 'go_to', { position: position(0, 61, -32), range: 0 }],
    ['Slayer', 'destroy_crystal', {}],
    ['Slayer', 'fight_dragon'],
  ])
  expect(fixture.awarded()).toBe(true)
})

it('walks from the last crystal to verified island terrain near the dragon arena', async () => {
  const fixture = setup(CASES[1])
  let feet = position(-31.5, 60, 32.5)
  fixture.bodyPosition.mockImplementation(() => feet)
  fixture.isBuilt.mockImplementation(({ x, y, z }, pattern) => {
    if (x === -32 && z === 32) return pattern?.test(y === 59 ? 'end_stone' : 'air') ?? false
    if (x === 0 && z === 16) return pattern?.test(y === 61 ? 'end_stone' : 'air') ?? false
    return false
  })
  fixture.invokeSkill.mockImplementation((_name, skill) => {
    if (skill === 'destroy_crystal') fixture.state.crystals = 0
    if (skill === 'go_to') feet = position(0.5, 62, 16.5)
    if (skill === 'fight_dragon') fixture.state.boss = -1
    return Promise.resolve({ ok: true, out: true, took: 0 })
  })

  await fightDragon(fixture.ctx)
  expect(fixture.invokeSkill.mock.calls).toEqual([
    ['Slayer', 'destroy_crystal', { crystalId: CRYSTAL_ID }],
    ['Slayer', 'go_to', { position: position(0, 62, 16), range: 0 }],
    ['Slayer', 'fight_dragon'],
  ])
  expect(fixture.awarded()).toBe(true)
})

it.each([
  { dragonRemains: true, fightSucceeded: true },
  { dragonRemains: false, fightSucceeded: false },
])('requires a verified kill and an empty loaded arena (%j)', async ({ dragonRemains, fightSucceeded }) => {
  const fixture = setup(CASES[1])
  fixture.invokeSkill.mockImplementation((_agent, skill) => {
    if (skill === 'destroy_crystal') fixture.state.crystals = 0
    if (skill === 'fight_dragon') {
      if (!dragonRemains) fixture.state.boss = -1
      if (!fightSucceeded)
        return Promise.resolve({ ok: false, code: 'TARGET_GONE', detail: 'Dragon left observation', took: 0 })
    }
    return Promise.resolve({ ok: true, out: null, took: 0 })
  })
  await fightDragon(fixture.ctx)
  expect(fixture.invokeSkill).toHaveBeenNthCalledWith(2, 'Slayer', 'fight_dragon')
  expect(fixture.awarded()).toBe(false)
})
