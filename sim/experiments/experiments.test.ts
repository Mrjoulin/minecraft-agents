import { describe, expect, it } from 'vitest'
import type { EventData, EventKind } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import {
  BASELINE,
  ConditionSchema,
  ablationMatrix,
  aggregateCondition,
  aggregateExperiment,
  createAssistExecutor,
  createExperimentRunner,
  median,
  renderExperimentTable,
  wilsonInterval,
  type Condition,
  type ExperimentResult,
  type RunExecutor,
  type RunOutcome,
} from './index.js'

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() }

const outcome = (patch: Partial<RunOutcome> = {}): RunOutcome => ({
  ok: true,
  assisted: false,
  gameMs: 7_200_000,
  deaths: 1,
  revisions: 4,
  llmCalls: 500,
  llmTokens: 200_000,
  ...patch,
})

describe('ablation matrix', () => {
  it('covers the axes one at a time from the baseline, plus the autonomous demo pair', () => {
    const conditions = ablationMatrix()
    const byId = new Map(conditions.map((c) => [c.id, c]))
    expect(conditions).toHaveLength(13)
    expect(new Set(conditions.map((c) => c.id)).size).toBe(13)
    expect(byId.get('baseline')).toEqual(BASELINE)
    const axes = conditions
      .filter((c) => c.id !== BASELINE.id)
      .map((c) => {
        const diff = Object.keys(BASELINE)
          .filter((k) => k !== 'id')
          .filter((k) => c[k as keyof Condition] !== BASELINE[k as keyof Condition])
        return diff.length === 1 ? diff[0] : `${diff.join(',')} (not one axis)`
      })
    expect(new Set(axes)).toEqual(
      new Set([
        'personas',
        'personas',
        'factTools',
        'commanderModel',
        'commanderModel',
        'workers',
        'workers',
        'revisionLimits',
        'revisionLimits',
        'commanderBriefing',
        'teamMode',
        'personas,teamMode (not one axis)',
      ]),
    )
  })

  it('rejects impossible conditions', () => {
    expect(ConditionSchema.safeParse({ ...BASELINE, workers: 1 }).success).toBe(false)
    expect(ConditionSchema.safeParse({ ...BASELINE, workers: 6 }).success).toBe(false)
    expect(ConditionSchema.safeParse({ ...BASELINE, personas: 'public' }).success).toBe(false)
  })
})

describe('stats', () => {
  it('gives Wilson intervals with the known 95 % bounds', () => {
    const [lo0, hi0] = wilsonInterval(0, 10)
    expect(lo0).toBe(0)
    expect(hi0).toBeCloseTo(0.2775, 3)
    const [lo10, hi10] = wilsonInterval(10, 10)
    expect(lo10).toBeCloseTo(0.7225, 3)
    expect(hi10).toBeGreaterThan(0.99)
    const [lo5, hi5] = wilsonInterval(5, 10)
    expect(lo5).toBeLessThan(0.5)
    expect(hi5).toBeGreaterThan(0.5)
  })

  it('computes medians for odd, even and empty samples', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([])).toBe(0)
  })
})

describe('experiment runner', () => {
  it('plays every condition × run and reports the outcomes per condition', async () => {
    const events: { kind: EventKind; data: EventData }[] = []
    const seen: string[] = []
    const executor: RunExecutor = {
      play(condition, run) {
        seen.push(`${condition.id}#${run}`)
        return Promise.resolve(outcome({ ok: condition.personas !== 'none', gameMs: 6_000_000 + run }))
      },
    }
    const runner = createExperimentRunner({
      conditions: [BASELINE, { ...BASELINE, id: 'personas-none', personas: 'none' }],
      runsPerCondition: 3,
      executor,
      record: (kind, data = {}) => {
        events.push({ kind, data })
        return { t: 0, kind, ...data }
      },
      clock,
    })
    const results = await runner.run()

    expect(seen).toEqual([
      'baseline#1',
      'baseline#2',
      'baseline#3',
      'personas-none#1',
      'personas-none#2',
      'personas-none#3',
    ])
    expect(results).toHaveLength(2)
    expect(results[0]?.runs).toHaveLength(3)
    expect(results[1]?.runs.every((r) => !r.ok)).toBe(true)
    expect(events.filter((e) => e.data.phase === 'done')).toHaveLength(6)
  })
})

describe('aggregation and table', () => {
  const cell = (id: string, outcomes: RunOutcome[]): ExperimentResult => ({
    condition: { ...BASELINE, id },
    runs: outcomes,
  })

  it('summarises a condition: success excludes assists, medians over ok runs only', () => {
    const summary = aggregateCondition(BASELINE, [
      outcome({}),
      outcome({ gameMs: 9_000_000 }),
      outcome({ ok: false, assisted: true }),
      outcome({ ok: false }),
    ])
    expect(summary.runs).toBe(4)
    expect(summary.assisted).toBe(1)
    expect(summary.success).toBe(50)
    expect(summary.ci[0]).toBeLessThan(50)
    expect(summary.ci[1]).toBeGreaterThan(50)
    expect(summary.medianGameMin).toBe(135)
    expect(summary.deathsPerRun).toBe(1)
    expect(summary.revisionsPerRun).toBe(4)
    expect(summary.tokensPerRun).toBe(200_000)
  })

  it('renders one markdown row per condition with the interval', () => {
    const results = [cell('baseline', [outcome({})]), cell('fact-tools-off', [outcome({ ok: false })])]
    const text = renderExperimentTable(aggregateExperiment(results))
    expect(text).toContain(
      '| condition | runs | assisted | success | 95 % CI | median game min | deaths/run | revisions/run | tokens/run |',
    )
    expect(text).toContain('| baseline | 1 | 0 | 100 % | 21–100 % |')
    expect(text).toContain('| fact-tools-off | 1 | 0 | 0 % | 0–79 % |')
  })

  it('keeps an all-assisted cell at zero success with the assist count visible', () => {
    const summary = aggregateCondition(BASELINE, [
      outcome({ ok: false, assisted: true }),
      outcome({ ok: false, assisted: true }),
    ])
    expect(summary.success).toBe(0)
    expect(summary.assisted).toBe(2)
    expect(renderExperimentTable([summary])).toContain('| 2 | 2 | 0 % |')
  })
})

describe('assist executor', () => {
  it('never succeeds: the run is an assist, so rates start honestly at zero', async () => {
    const executor = createAssistExecutor()
    for (const condition of ablationMatrix()) {
      const play = await executor.play(condition, 1)
      expect(play.ok).toBe(false)
      expect(play.assisted).toBe(true)
    }
  })
})
