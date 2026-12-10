import { describe, expect, it } from 'vitest'
import { defineScenario } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import type { WorldManifest } from '../runner/index.js'
import {
  chainFlagsProblem,
  parseChainFlags,
  parseStageBudgets,
  withStageBudgets,
  type ChainFlags,
} from './chain-flags.js'
import { DRAGON_CHAIN, type ChainConfig, type StageResult } from './chain.js'
import { assistedHandover, endPlatformCommands } from './handover.js'
import { createChainRunner, type StagePlayer } from './index.js'
import { chooseStart } from './stage-start.js'

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() }

function stageResult(over: Partial<StageResult>): StageResult {
  return {
    id: 'm0',
    title: 'Camp',
    ok: true,
    assisted: false,
    deaths: 0,
    gameMs: 0,
    tookMs: 0,
    note: '',
    runId: 'run-1',
    checkpoint: 'cp-1',
    ...over,
  }
}

describe('demo flags', () => {
  it('builds the demo settings and the other options', () => {
    const parsed = parseChainFlags([
      '--world',
      'pool-1',
      '--demo',
      '--public-host',
      '0.0.0.0',
      '--view-distance',
      '10',
      '--continue-on-fail',
      '--from-checkpoint',
      'cp',
      '--llm',
      'x',
    ])
    expect(parsed).toMatchObject({
      ok: true,
      flags: {
        world: 'pool-1',
        demo: { worldRules: true, spectators: true, publicHost: '0.0.0.0', viewDistance: 10 },
        continueOnFail: true,
        fromCheckpoint: 'cp',
      },
      rest: ['--llm', 'x'],
    })
  })

  it('refuses host and view distance without --demo, and bad values', () => {
    expect(parseChainFlags(['--public-host', '0.0.0.0']).ok).toBe(false)
    expect(parseChainFlags(['--demo', '--view-distance', '1']).ok).toBe(false)
    expect(parseChainFlags(['--world']).ok).toBe(false)
    expect(parseChainFlags(['--variant', 'no-such-variant']).ok).toBe(false)
  })

  it('takes a registered variant for every stage (A7)', () => {
    const parsed = parseChainFlags(['--variant', 'autonomous-personas-none'])
    expect(parsed.ok && parsed.flags.variant).toBe('autonomous-personas-none')
  })

  it('parses stage budgets and applies them over the chain', () => {
    expect(parseStageBudgets('m0=15,m8=30')).toEqual({ m0: 15, m8: 30 })
    expect(typeof parseStageBudgets('m9=3')).toBe('string')
    expect(typeof parseStageBudgets('m0=0')).toBe('string')
    const shaped = withStageBudgets(DRAGON_CHAIN, { m1: 7 })
    expect(shaped.stages.map((s) => s.timeoutGameMin)).toEqual([15, 7, 45, 30, 20, 45, 45, 45, 45])
  })

  it('refuses --continue-on-fail for an L3 chain', () => {
    const flags = { continueOnFail: true } as ChainFlags
    expect(chainFlagsProblem({ ...DRAGON_CHAIN, autonomy: 'L3' }, flags)).toContain('L3')
    expect(chainFlagsProblem(DRAGON_CHAIN, flags)).toBeNull()
  })
})

describe('stage start', () => {
  const rules = { fromCheckpoint: 'saved', assistFailed: true }

  it('starts the first stage from --from-checkpoint', () => {
    expect(chooseStart(undefined, rules)).toEqual({ ok: true, checkpoint: 'saved', assistReason: null })
  })

  it('hands a reached stage over plainly and an unreached one by assist', () => {
    expect(chooseStart(stageResult({}), rules)).toMatchObject({ checkpoint: 'cp-1', assistReason: null })
    expect(chooseStart(stageResult({ ok: false }), rules)).toMatchObject({
      checkpoint: 'cp-1',
      assistReason: 'stage m0 was not reached',
    })
  })

  it('falls back to the scenario start without a checkpoint, or refuses when assists are off', () => {
    const none = stageResult({ ok: false, checkpoint: null })
    expect(chooseStart(none, rules)).toMatchObject({ ok: true, checkpoint: null })
    expect(chooseStart(none, { fromCheckpoint: null, assistFailed: false }).ok).toBe(false)
  })
})

describe('assisted hand-over', () => {
  const manifest = {
    places: {
      camp: { x: 1, z: 2, dimension: 'overworld' },
      'end-arrival': { x: 100, z: 0, y: 49, dimension: 'the_end' },
    },
  } as unknown as WorldManifest
  const scenarioAt = (at: string, kit: string | null) =>
    defineScenario({
      id: 'next',
      kind: 'milestone',
      world: 'local',
      start: { synthetic: { agents: [{ name: 'Commander', at, kit }] } },
      team: { commander: 'Commander', workers: 0, personas: 'none' },
      success: () => true,
      timeout: { gameMinutes: 1 },
    })

  it('teleports and equips the team; the End gets its platform first', () => {
    const camp = assistedHandover(scenarioAt('camp', 'iron-age'), manifest)
    if (!camp.ok) throw new Error(camp.message)
    expect(camp.handover.commands).toContain('clear Commander')
    expect(camp.handover.commands.some((c) => c.includes('tp Commander'))).toBe(true)
    const end = assistedHandover(scenarioAt('end-arrival', 'end-team'), manifest)
    if (!end.ok) throw new Error(end.message)
    expect(end.handover.commands.slice(0, 2)).toEqual(endPlatformCommands())
    expect(end.handover.commands[0]).toContain('fill 98 48 -2 102 48 2 minecraft:obsidian')
  })

  it('names an unknown place or kit', () => {
    expect(assistedHandover(scenarioAt('nowhere', null), manifest).ok).toBe(false)
    expect(assistedHandover(scenarioAt('camp', 'no-such-kit'), manifest).ok).toBe(false)
  })
})

describe('continue on fail', () => {
  const config: ChainConfig = { id: 'c', autonomy: 'L2', stages: DRAGON_CHAIN.stages.slice(0, 3) }
  const failFirst: StagePlayer = {
    play: (stage) =>
      Promise.resolve({
        reached: stage.id !== 'm0',
        assisted: false,
        deaths: 0,
        gameMs: 0,
        note: 'n',
        checkpoint: `cp-${stage.id}`,
      }),
  }
  const deps = { config, player: failFirst, record: () => ({ t: 0, kind: 'status' as const }), clock }

  it('stops at the first failure by default and goes on with the flag, printing the checkpoints', async () => {
    expect((await createChainRunner(deps).run()).stages).toHaveLength(1)
    const lines: string[] = []
    const say = (line: string): void => {
      lines.push(line)
    }
    const result = await createChainRunner({ ...deps, continueOnFail: true, say }).run()
    expect(result.stages.map((s) => s.id)).toEqual(['m0', 'm1', 'm2'])
    expect(result.ok).toBe(false)
    expect(lines.filter((l) => l.includes('checkpoint saved: cp-'))).toHaveLength(3)
  })

  it('refuses to continue an L3 chain', () => {
    expect(() =>
      createChainRunner({ ...deps, config: { ...config, autonomy: 'L3' }, continueOnFail: true }),
    ).toThrow(/L3/)
  })
})
