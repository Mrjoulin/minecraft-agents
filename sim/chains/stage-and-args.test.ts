import { describe, expect, it } from 'vitest'
import { defineScenario } from '../../src/contracts/index.js'
import { milestoneScenario, MILESTONE_IDS, campFixtures } from '../suite/index.js'
import {
  DRAGON_CHAIN,
  SKILL_SMOKE_CHAIN,
  createFixedPorts,
  parsePlayerArgs,
  rulesOnly,
  shapeChain,
  stageScenario,
} from './index.js'

const milestone = (id: string) => ({
  scenario: milestoneScenario({
    id,
    phase: 'm1',
    place: 'camp',
    kit: null,
    fixtures: campFixtures(),
    measure: [MILESTONE_IDS.stoneAge],
    success: ({ reached }) => reached(MILESTONE_IDS.stoneAge),
    timeoutMinutes: 30,
  }),
  act: null,
  file: 'm.ts',
})

describe('stageScenario', () => {
  it('starts a later milestone stage from the checkpoint with its rules but without the fixtures', () => {
    const staged = stageScenario(milestone('m1-stone-age'), { checkpoint: 'cp-9', timeoutGameMin: 12 })
    expect(staged.scenario.start).toEqual({ checkpoint: 'cp-9' })
    expect(staged.scenario.timeout.gameMinutes).toBe(12)
    expect(staged.scenario.setup.length).toBeGreaterThan(0)
    expect(staged.scenario.setup.some((c) => c.includes('crafting_table'))).toBe(false)
    expect(staged.scenario.setup).toContain('difficulty normal')
    expect(staged.scenario.goal).toBe(milestone('x').scenario.goal)
  })

  it('keeps the whole scenario of the first stage except for the budget', () => {
    const loaded = milestone('m1-stone-age')
    const staged = stageScenario(loaded, { checkpoint: null, timeoutGameMin: 12 })
    expect(staged.scenario.start).toEqual(loaded.scenario.start)
    expect(staged.scenario.setup).toEqual(loaded.scenario.setup)
    expect(loaded.scenario.timeout.gameMinutes).toBe(30)
  })

  it('keeps the setup of a skill scenario even from a checkpoint', () => {
    const loaded = {
      scenario: defineScenario({
        id: 'zombies',
        kind: 'skill',
        world: 'fake',
        start: { synthetic: { agents: [{ name: 'Tester', at: 'spot', kit: null }] } },
        team: { commander: null, workers: 0, personas: 'none' },
        setup: ['summon minecraft:zombie ~ ~ ~'],
        success: () => true,
        timeout: { gameMinutes: 2 },
      }),
      act: null,
      file: 'z.ts',
    }
    const staged = stageScenario(loaded, { checkpoint: 'cp-1', timeoutGameMin: 3 })
    expect(staged.scenario.setup).toEqual(['summon minecraft:zombie ~ ~ ~'])
    expect(staged.scenario.start).toEqual({ checkpoint: 'cp-1' })
  })

  it('does not change the loaded scenario', () => {
    const loaded = milestone('m1-stone-age')
    stageScenario(loaded, { checkpoint: 'cp', timeoutGameMin: 1 })
    expect('synthetic' in loaded.scenario.start).toBe(true)
  })

  it('rulesOnly keeps rule commands and drops placed state', () => {
    expect(
      rulesOnly(['gamerule doMobSpawning true', 'setblock ~ ~ ~ minecraft:chest', 'difficulty normal']),
    ).toEqual(['gamerule doMobSpawning true', 'difficulty normal'])
  })
})

describe('player args', () => {
  it('defaults to the assist player in stub mode on any free ports', () => {
    expect(parsePlayerArgs([])).toEqual({
      ok: true,
      args: {
        player: 'assist',
        llm: 'stub',
        ports: null,
        flavour: null,
        variant: null,
        stages: null,
        budgetGameMin: null,
      },
      rest: [],
    })
  })

  it('reads the flags and hands unknown ones back', () => {
    const parsed = parsePlayerArgs([
      '--player',
      'scenario',
      '--llm',
      'replay',
      '--port',
      '27200',
      '--rcon-port',
      '27201',
      '--stages',
      'm1,m0',
      '--budget-game-min',
      '2',
      '--flavour',
      'paper',
      '--chain',
      'x',
    ])
    expect(parsed).toMatchObject({
      ok: true,
      args: {
        player: 'scenario',
        llm: 'replay',
        ports: { game: 27200, rcon: 27201 },
        stages: ['m0', 'm1'],
        budgetGameMin: 2,
        flavour: 'paper',
      },
      rest: ['--chain', 'x'],
    })
  })

  it.each([
    [['--player', 'robot'], '--player'],
    [['--llm', 'psychic'], '--llm'],
    [['--port', '27200'], 'go together'],
    [['--port', '1', '--rcon-port', '1'], 'must differ'],
    [['--stages', 'm0,zz'], 'zz'],
    [['--budget-game-min', '0'], '--budget-game-min'],
  ])('rejects %j', (argv, fragment) => {
    const parsed = parsePlayerArgs(argv)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.message).toContain(fragment)
  })

  it('passes a registered variant through', () => {
    const parsed = parsePlayerArgs(['--variant', 'speedrun-briefing'])
    expect(parsed).toMatchObject({ ok: true, args: { variant: 'speedrun-briefing' } })
  })

  it('rejects an unknown variant and names the registered ones', () => {
    const parsed = parsePlayerArgs(['--variant', 'psychic'])
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.message).toContain('speedrun-briefing')
    expect(parsePlayerArgs(['--variant']).ok).toBe(false)
  })
})

describe('shapeChain', () => {
  it('restricts the stages, replaces budgets and gives a restricted chain its own id', () => {
    const shaped = shapeChain(DRAGON_CHAIN, { stages: ['m0', 'm1'], budgetGameMin: 2 })
    expect(shaped.id).toBe('dragon-l2-m0-m1')
    expect(shaped.stages.map((s) => [s.id, s.timeoutGameMin])).toEqual([
      ['m0', 2],
      ['m1', 2],
    ])
    expect(DRAGON_CHAIN.stages[0]?.timeoutGameMin).toBe(15)
  })

  it('leaves a chain without options as it is', () => {
    expect(shapeChain(SKILL_SMOKE_CHAIN, { stages: null, budgetGameMin: null })).toEqual(SKILL_SMOKE_CHAIN)
  })
})

describe('fixed ports', () => {
  it('serves one holder at a time', async () => {
    const ports = createFixedPorts({ game: 1, rcon: 2 })
    const held = await ports.acquire()
    expect(held).toEqual({ game: 1, rcon: 2 })
    expect(await ports.acquire()).toBeNull()
    ports.release({ game: 1, rcon: 2 })
    expect(await ports.acquire()).toEqual({ game: 1, rcon: 2 })
  })
})
