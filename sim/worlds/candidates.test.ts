import { describe, expect, it } from 'vitest'
import { CandidatesFileSchema, seedsToScreen, withScreenings } from './candidates.js'
import type { ScreenResult } from './screen.js'

const FILE = CandidatesFileSchema.parse({
  candidates: [
    { seed: '8363883376303312479', source: 'https://example.test/a', claimed: 'village 80' },
    { seed: -42, source: 'random' },
  ],
})

const RESULT: ScreenResult = {
  seed: '8363883376303312479',
  spawn: { x: 0, z: 0 },
  spawnDry: true,
  stats: { village: 80 },
  verdict: { pass: false, failures: ['fortress not found'], score: null },
  seconds: 12,
  error: null,
}

describe('candidates file', () => {
  it('defaults the optional fields and turns integer seeds into text', () => {
    expect(FILE.candidates[1]).toEqual({
      seed: '-42',
      source: 'random',
      claimed: '',
      note: '',
      worldId: null,
      screening: null,
    })
  })

  it('screens what has no result yet, or everything on request', () => {
    expect(seedsToScreen(FILE, false)).toEqual(['8363883376303312479', '-42'])
    const screened = withScreenings(FILE, [RESULT], '2026-12-08T10:00:00.000Z')
    expect(seedsToScreen(screened, false)).toEqual(['-42'])
    expect(seedsToScreen(screened, true)).toEqual(['8363883376303312479', '-42'])
  })

  it('stores a result on its candidate without changing the original or other candidates', () => {
    const before = JSON.stringify(FILE)
    const screened = withScreenings(FILE, [RESULT, { ...RESULT, seed: '1' }], '2026-12-08T10:00:00.000Z')
    expect(JSON.stringify(FILE)).toBe(before)
    expect(screened.candidates[0]?.screening).toMatchObject({
      pass: false,
      failures: ['fortress not found'],
      stats: { village: 80 },
      screenedAt: '2026-12-08T10:00:00.000Z',
    })
    expect(screened.candidates[1]).toEqual(FILE.candidates[1])
    expect(CandidatesFileSchema.safeParse(screened).success).toBe(true)
  })
})
