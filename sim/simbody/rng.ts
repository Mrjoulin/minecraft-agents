// Seeded random numbers so a SimBody run is reproducible (mulberry32).
const MULBERRY_INCREMENT = 0x6d2b79f5
const MULBERRY_MIX_A = 15
const MULBERRY_MIX_B = 7
const MULBERRY_MIX_C = 61
const MULBERRY_MIX_D = 14
const UINT32_RANGE = 4_294_967_296

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number
  /** True with probability `p` (clamped to 0..1). */
  chance(p: number): boolean
  /** Uniform integer in [min, max], both included. */
  int(min: number, max: number): number
}

/** A deterministic generator: the same seed gives the same sequence. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + MULBERRY_INCREMENT) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> MULBERRY_MIX_A), t | 1)
    t ^= t + Math.imul(t ^ (t >>> MULBERRY_MIX_B), t | MULBERRY_MIX_C)
    return ((t ^ (t >>> MULBERRY_MIX_D)) >>> 0) / UINT32_RANGE
  }
  return Object.freeze({
    next,
    chance: (p: number) => next() < p,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
  })
}
