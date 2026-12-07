import { describe, expect, it } from 'vitest'
import { createView, evaluateOnce, mergeCounts, ticksToMinutes, type Facts } from './evaluate.js'
import { decideEnd, defaultWallCapMs, ACT_GRACE_MS, type EndInputs } from './end-state.js'

const facts = (over: Partial<Facts> = {}): Facts => ({
  gameMinutes: 1,
  deaths: 0,
  counts: new Map(),
  reached: new Set(),
  ...over,
})

describe('createView', () => {
  it('reads counts, reached milestones, deaths and time', () => {
    const view = createView(
      facts({ counts: new Map([['stick', 3]]), reached: new Set(['m1']), deaths: 2, gameMinutes: 4 }),
      () => undefined,
    )
    expect(view.team.count('stick')).toBe(3)
    expect(view.reached('m1')).toBe(true)
    expect(view.reached('m2')).toBe(false)
    expect(view.team.deaths).toBe(2)
    expect(view.gameMinutes).toBe(4)
  })
  it('reports items it has no count for and reads them as 0', () => {
    const missing: string[] = []
    const view = createView(facts(), (item) => missing.push(item))
    expect(view.team.count('stick')).toBe(0)
    expect(missing).toEqual(['stick'])
  })
})

describe('evaluateOnce', () => {
  const scenario = {
    success: ({ team }: { team: { count: (i: string) => number } }) => team.count('plank') >= 8,
    fail: ({ team }: { team: { count: (i: string) => number; deaths: number } }) =>
      team.deaths > 0 || team.count('bad') > 0,
  }

  it('lists the items the predicates asked for but nobody fetched', () => {
    const result = evaluateOnce(scenario, facts())
    expect([...result.missing].sort()).toEqual(['bad', 'plank'])
    expect(result.success).toBe(false)
  })
  it('evaluates both predicates on complete facts', () => {
    const result = evaluateOnce(
      scenario,
      facts({
        counts: new Map([
          ['plank', 8],
          ['bad', 0],
        ]),
      }),
    )
    expect(result).toEqual({ success: true, fail: false, missing: [] })
  })
  it('treats a scenario without a fail predicate as never failing', () => {
    expect(evaluateOnce({ success: () => false, fail: null }, facts()).fail).toBe(false)
  })
  it('only asks for what short-circuiting leaves in play', () => {
    const result = evaluateOnce(
      { success: () => false, fail: ({ team }) => team.deaths > 0 || team.count('x') > 0 },
      facts({ deaths: 1 }),
    )
    expect(result.fail).toBe(true)
    expect(result.missing).toEqual([])
  })
})

describe('helpers', () => {
  it('merges counts with newer values winning', () => {
    const merged = mergeCounts(
      new Map([
        ['a', 1],
        ['b', 2],
      ]),
      new Map([['b', 5]]),
    )
    expect([...merged]).toEqual([
      ['a', 1],
      ['b', 5],
    ])
  })
  it('converts ticks to minutes and never goes negative', () => {
    expect(ticksToMinutes(2400)).toBe(2)
    expect(ticksToMinutes(-5)).toBe(0)
  })
})

const inputs = (over: Partial<EndInputs> = {}): EndInputs => ({
  aborted: false,
  stopRequested: false,
  act: { state: 'none' },
  verdict: { success: false, fail: false },
  gameMinutes: 1,
  timeoutGameMinutes: 5,
  nowMs: 1000,
  wallMs: 1000,
  wallCapMs: 100_000,
  ...over,
})

describe('decideEnd', () => {
  it('keeps going when nothing happened', () => {
    expect(decideEnd(inputs())).toBeNull()
  })
  it('passes on the success predicate and fails on the fail predicate', () => {
    expect(decideEnd(inputs({ verdict: { success: true, fail: false } }))?.status).toBe('passed')
    expect(decideEnd(inputs({ verdict: { success: false, fail: true } }))?.status).toBe('failed')
  })
  it('lets success win over a timeout in the same poll', () => {
    const end = decideEnd(inputs({ verdict: { success: true, fail: false }, gameMinutes: 9 }))
    expect(end?.status).toBe('passed')
  })
  it('does not decide from an incomplete evaluation', () => {
    expect(decideEnd(inputs({ verdict: null }))).toBeNull()
  })
  it('times out on game time and on the wall-clock cap', () => {
    expect(decideEnd(inputs({ gameMinutes: 5 }))).toEqual({ status: 'timeout', reason: 'game-time timeout' })
    expect(decideEnd(inputs({ wallMs: 100_000 }))).toEqual({ status: 'timeout', reason: 'wall-clock cap' })
  })
  it('cancels on abort and stop requests before anything else', () => {
    const win = { verdict: { success: true, fail: false } }
    expect(decideEnd(inputs({ aborted: true, ...win }))?.status).toBe('cancelled')
    expect(decideEnd(inputs({ stopRequested: true, ...win }))?.reason).toBe('stop requested')
  })
  it('ends in error when the skill scenario threw', () => {
    const end = decideEnd(inputs({ act: { state: 'threw', message: 'boom' } }))
    expect(end).toEqual({ status: 'error', reason: 'skill scenario threw: boom' })
  })
  it('fails a skill scenario whose act returned and whose predicate stayed false past the grace period', () => {
    const act = { state: 'done', atMs: 0 } as const
    expect(decideEnd(inputs({ act, nowMs: ACT_GRACE_MS - 1 }))).toBeNull()
    expect(decideEnd(inputs({ act, nowMs: ACT_GRACE_MS }))?.status).toBe('failed')
  })
  it('still passes during the grace period when the predicate turns true', () => {
    const act = { state: 'done', atMs: 0 } as const
    expect(decideEnd(inputs({ act, nowMs: 5, verdict: { success: true, fail: false } }))?.status).toBe(
      'passed',
    )
  })
})

describe('defaultWallCapMs', () => {
  it('is twice the game timeout plus a minute', () => {
    expect(defaultWallCapMs(3)).toBe(3 * 60_000 * 2 + 60_000)
  })
})
