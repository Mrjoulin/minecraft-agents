import { describe, expect, it } from 'vitest'
import { SCREEN_LIMITS, judgeSeed, rankPassing } from './screen-score.js'

const GOOD = { village: 80, stronghold: 1400, fortress: 200, bastion: 150 }
const STRONGHOLD_LIMIT = SCREEN_LIMITS.stronghold
const FORTRESS_LIMIT = SCREEN_LIMITS.fortress
const BASTION_LIMIT = SCREEN_LIMITS.bastion

describe('judgeSeed', () => {
  it('passes a world with everything inside the limits and a dry spawn', () => {
    const verdict = judgeSeed({ spawnDry: true, stats: GOOD })
    expect(verdict.pass).toBe(true)
    expect(verdict.failures).toEqual([])
    expect(verdict.score).toBeCloseTo(
      80 / 200 + 1400 / STRONGHOLD_LIMIT + 200 / FORTRESS_LIMIT + 150 / BASTION_LIMIT,
      3,
    )
  })

  it('passes exactly at a limit and fails one block over', () => {
    const atLimit = { ...SCREEN_LIMITS }
    expect(judgeSeed({ spawnDry: true, stats: atLimit }).pass).toBe(true)
    const over = judgeSeed({ spawnDry: true, stats: { ...atLimit, village: SCREEN_LIMITS.village + 1 } })
    expect(over.pass).toBe(false)
    expect(over.failures).toEqual([`village ${SCREEN_LIMITS.village + 1} > ${SCREEN_LIMITS.village}`])
  })

  it('names every reason, including a wet spawn', () => {
    const verdict = judgeSeed({
      spawnDry: false,
      stats: { ...GOOD, stronghold: STRONGHOLD_LIMIT + 100, bastion: BASTION_LIMIT + 50 },
    })
    expect(verdict.pass).toBe(false)
    expect(verdict.failures).toEqual([
      'spawn is not dry land',
      `stronghold ${STRONGHOLD_LIMIT + 100} > ${STRONGHOLD_LIMIT}`,
      `bastion ${BASTION_LIMIT + 50} > ${BASTION_LIMIT}`,
    ])
  })

  it('fails with no score when a place was not found', () => {
    const rest = Object.fromEntries(Object.entries(GOOD).filter(([place]) => place !== 'fortress'))
    const verdict = judgeSeed({ spawnDry: true, stats: rest })
    expect(verdict).toEqual({ pass: false, failures: ['fortress not found'], score: null })
  })

  it('does not care about places without a limit, such as the ruined portal', () => {
    expect(judgeSeed({ spawnDry: true, stats: { ...GOOD, 'ruined-portal': 5000 } }).pass).toBe(true)
  })

  it('takes custom limits', () => {
    expect(judgeSeed({ spawnDry: true, stats: { village: 10 } }, { village: 5 }).pass).toBe(false)
  })
})

describe('rankPassing', () => {
  const seed = (name: string, pass: boolean, score: number | null) => ({
    seed: name,
    verdict: { pass, failures: [], score },
  })

  it('keeps passing seeds, closest first, without touching the input', () => {
    const input = [
      seed('far', true, 2),
      seed('bad', false, 0.1),
      seed('near', true, 1),
      seed('none', true, null),
    ]
    const copy = [...input]
    expect(rankPassing(input).map((r) => r.seed)).toEqual(['near', 'far'])
    expect(input).toEqual(copy)
  })
})
