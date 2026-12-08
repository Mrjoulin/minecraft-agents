import { describe, expect, it } from 'vitest'
import {
  checkEventPayload,
  type EventData,
  type EventKind,
  type RecordEvent,
} from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import {
  ChainConfigSchema,
  ChainResultSchema,
  DRAGON_CHAIN,
  SPEEDRUN_CHAIN,
  aggregateChains,
  createAssistPlayer,
  createChainRunner,
  renderChainSummary,
  takeChainFlag,
  type ChainConfig,
  type ChainResult,
  type StagePlayer,
  type StagePlayResult,
} from './index.js'

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() }

function spyRecord(events: { kind: EventKind; data: EventData }[] = []): RecordEvent {
  return (kind, data = {}) => {
    events.push({ kind, data })
    return { t: 0, kind, ...data }
  }
}

/** A scripted player: one outcome per stage id, reached-by-default for the rest. */
function scriptedPlayer(outcomes: Readonly<Record<string, Partial<StagePlayResult>>>): {
  player: StagePlayer
  handoffs: string[]
} {
  const handoffs: string[] = []
  const player: StagePlayer = {
    play(stage, handoff) {
      handoffs.push(`${stage.id}@${handoff.index}`)
      return Promise.resolve({
        reached: true,
        assisted: false,
        deaths: 0,
        gameMs: 1000,
        note: '',
        ...(outcomes[stage.id] ?? {}),
      })
    },
  }
  return { player, handoffs }
}

const threeStages: ChainConfig = {
  id: 'test-chain',
  autonomy: 'L2',
  stages: [
    { id: 'm0', title: 'Camp', timeoutGameMin: 1 },
    { id: 'm1', title: 'Stone age', timeoutGameMin: 1 },
    { id: 'm2', title: 'Iron age', timeoutGameMin: 1 },
  ],
}

describe('chain runner', () => {
  it('plays stages in order, records milestones and hands the previous results over', async () => {
    const events: { kind: EventKind; data: EventData }[] = []
    const { player, handoffs } = scriptedPlayer({})
    const runner = createChainRunner({ config: threeStages, player, record: spyRecord(events), clock })
    const result = await runner.run()

    expect(handoffs).toEqual(['m0@0', 'm1@1', 'm2@2'])
    expect(result.ok).toBe(true)
    expect(result.full).toBe(true)
    expect(result.totalGameMs).toBe(3000)
    expect(result.stages.map((s) => s.id)).toEqual(['m0', 'm1', 'm2'])
    const milestones = events.filter((e) => e.kind === 'milestone')
    expect(milestones.map((e) => e.data.id)).toEqual(['m0', 'm1', 'm2'])
    for (const e of events) expect(checkEventPayload(e.kind, e.data)).toEqual({ ok: true })
    expect(events.some((e) => e.kind === 'gm.assist')).toBe(false)
  })

  it('stops at the first failed stage and marks the chain not ok', async () => {
    const events: { kind: EventKind; data: EventData }[] = []
    const { player, handoffs } = scriptedPlayer({ m1: { reached: false, note: 'no iron' } })
    const runner = createChainRunner({ config: threeStages, player, record: spyRecord(events), clock })
    const result = await runner.run()

    expect(handoffs).toEqual(['m0@0', 'm1@1'])
    expect(result.ok).toBe(false)
    expect(result.full).toBe(false)
    expect(result.stages.map((s) => s.id)).toEqual(['m0', 'm1'])
    expect(result.stages[1]?.ok).toBe(false)
    expect(events.filter((e) => e.kind === 'milestone').map((e) => e.data.id)).toEqual(['m0'])
  })

  it('logs a Game Master assist in L2 and keeps the chain going, but never as success', async () => {
    const events: { kind: EventKind; data: EventData }[] = []
    const { player } = scriptedPlayer({ m0: { assisted: true, note: 'give a camp' } })
    const runner = createChainRunner({ config: threeStages, player, record: spyRecord(events), clock })
    const result = await runner.run()

    expect(result.ok).toBe(true)
    expect(result.full).toBe(false)
    expect(result.stages[0]?.assisted).toBe(true)
    const assist = events.find((e) => e.kind === 'gm.assist')
    expect(assist?.data.milestone).toBe('m0')
    // The assisted reach fires no milestone event: E2 reads milestone times from them, and a
    // Game Master assist must not fold into measured times (05 §5.5.5).
    expect(events.filter((e) => e.kind === 'milestone').map((e) => e.data.id)).toEqual(['m1', 'm2'])
  })

  it('refuses assists in an L3 chain: the assisted stage fails and the chain stops', async () => {
    const events: { kind: EventKind; data: EventData }[] = []
    const { player, handoffs } = scriptedPlayer({ m0: { assisted: true } })
    const runner = createChainRunner({
      config: { ...threeStages, autonomy: 'L3' },
      player,
      record: spyRecord(events),
      clock,
    })
    const result = await runner.run()

    expect(handoffs).toEqual(['m0@0'])
    expect(result.ok).toBe(false)
    expect(result.stages[0]?.ok).toBe(false)
    expect(events.some((e) => e.kind === 'milestone')).toBe(false)
  })

  it('keeps the night reportable when a player throws: error recorded, failed stage, chain stops', async () => {
    const events: { kind: EventKind; data: EventData }[] = []
    const inner = scriptedPlayer({})
    const player: StagePlayer = {
      play(stage, handoff, signal) {
        if (stage.id === 'm1') return Promise.reject(new Error('checkpoint restore failed'))
        return inner.player.play(stage, handoff, signal)
      },
    }
    const runner = createChainRunner({ config: threeStages, player, record: spyRecord(events), clock })
    const result = await runner.run()

    expect(inner.handoffs).toEqual(['m0@0'])
    expect(result.ok).toBe(false)
    expect(result.stages.map((s) => s.id)).toEqual(['m0', 'm1'])
    expect(result.stages[1]?.note).toContain('checkpoint restore failed')
    const error = events.find((e) => e.kind === 'error')
    expect(String(error?.data.message)).toContain('checkpoint restore failed')
    expect(events.filter((e) => e.kind === 'milestone').map((e) => e.data.id)).toEqual(['m0'])
  })

  it('stop() aborts the run: the pending stage fails and the chain resolves', async () => {
    const events: { kind: EventKind; data: EventData }[] = []
    const player: StagePlayer = {
      play(_stage, _handoff, signal) {
        const aborted: StagePlayResult = {
          reached: false,
          assisted: false,
          deaths: 0,
          gameMs: 0,
          note: 'aborted',
        }
        return new Promise((resolve) => {
          if (signal?.aborted) resolve(aborted)
          else
            signal?.addEventListener('abort', () => {
              resolve(aborted)
            })
        })
      },
    }
    const runner = createChainRunner({ config: threeStages, player, record: spyRecord(events), clock })
    runner.stop()
    const result = await runner.run()

    expect(result.ok).toBe(false)
    expect(result.stages).toHaveLength(1)
    expect(result.stages[0]?.note).toBe('aborted')
  })
})

describe('assist player', () => {
  it('reaches every stage through an explicit assist, never as a real success', async () => {
    const player = createAssistPlayer()
    for (const stage of DRAGON_CHAIN.stages) {
      const play = await player.play(stage, { index: 0, isLast: false, previous: [] })
      expect(play.reached).toBe(true)
      expect(play.assisted).toBe(true)
    }
  })
})

describe('report', () => {
  const stage = (
    id: string,
    ok: boolean,
    assisted: boolean,
  ): { id: string; title: string; ok: boolean; assisted: boolean } => ({
    id,
    title: `stage ${id}`,
    ok,
    assisted,
  })
  const chain = (stages: { id: string; title: string; ok: boolean; assisted: boolean }[]): ChainResult =>
    ChainResultSchema.parse({
      chain: 'c',
      autonomy: 'L2',
      ok: stages.every((s) => s.ok),
      full: stages.every((s) => s.ok && !s.assisted),
      stages: stages.map((s) => ({ ...s, deaths: 0, gameMs: 0, tookMs: 0, note: '' })),
      totalGameMs: 0,
    })

  it('aggregates per milestone: assisted stages are attempts but never successes', () => {
    const results = [
      chain([stage('m0', true, false), stage('m1', true, true), stage('m2', true, false)]),
      chain([stage('m0', true, false), stage('m1', true, false)]),
      chain([stage('m0', false, false)]),
    ]
    const summary = aggregateChains(results)
    expect(summary.chains).toBe(3)
    expect(summary.completed).toBe(2)
    expect(summary.full).toBe(1)
    expect(summary.rows.map((r) => r.id)).toEqual(['m0', 'm1', 'm2'])
    const m0 = summary.rows[0]
    expect(m0).toMatchObject({ attempts: 3, reached: 2, assisted: 0 })
    const m1 = summary.rows[1]
    expect(m1).toMatchObject({ attempts: 2, reached: 1, assisted: 1 })
    const m2 = summary.rows[2]
    expect(m2).toMatchObject({ attempts: 1, reached: 1, assisted: 0 })
  })

  it('renders a markdown table with success rates', () => {
    const results = [
      chain([stage('m0', true, false), stage('m1', true, true)]),
      chain([stage('m0', true, false)]),
    ]
    const text = renderChainSummary(aggregateChains(results))
    expect(text).toContain('| stage | title | attempts | reached | assisted | success |')
    expect(text).toContain('| m0 | stage m0 | 2 | 2 | 0 | 100% |')
    expect(text).toContain('| m1 | stage m1 | 1 | 0 | 1 | 0% |')
    expect(text).toContain('chains: 2 attempted, 2 completed, 1 full')
  })
})

describe('schemas', () => {
  it('keeps DRAGON_CHAIN valid: nine stages from camp to the End', () => {
    expect(ChainConfigSchema.parse(DRAGON_CHAIN).stages.map((s) => s.id)).toEqual([
      'm0',
      'm1',
      'm2',
      'm3',
      'm4',
      'm5',
      'm6',
      'm7',
      'm8',
    ])
  })

  it('keeps SPEEDRUN_CHAIN inside one game hour: no diamonds (the bucket route skips them)', () => {
    const parsed = ChainConfigSchema.parse(SPEEDRUN_CHAIN)
    // The fast route lights the portal with buckets, so the diamonds stage is not on its path.
    expect(parsed.stages.map((s) => s.id)).toEqual(['m0', 'm1', 'm2', 'm4', 'm5', 'm6', 'm7', 'm8'])
    const budget = parsed.stages.reduce((sum, s) => sum + s.timeoutGameMin, 0)
    expect(budget).toBe(60)
    expect(budget).toBeLessThanOrEqual(60)
  })

  it('is chosen by id like the other chains', () => {
    const chosen = takeChainFlag(['--chain', 'speedrun-l2'])
    expect(chosen.ok).toBe(true)
    if (chosen.ok) expect(chosen.chain.id).toBe('speedrun-l2')
  })

  it('rejects an unknown stage id and an empty chain', () => {
    expect(
      ChainConfigSchema.safeParse({ ...threeStages, stages: [{ id: 'm9', title: 'x', timeoutGameMin: 1 }] })
        .success,
    ).toBe(false)
    expect(ChainConfigSchema.safeParse({ ...threeStages, stages: [] }).success).toBe(false)
  })
})
