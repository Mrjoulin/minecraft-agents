// The commander's beliefs about each worker (task A6): evidence scored per hypothesis with decay, the
// best trait-like and motive-like guess per worker, and the strongest evidence lines for its prompt.
import type { Belief } from '../../../contracts/index.js'
import { evidenceOf, type Evidence } from './evidence.js'
import { HYPOTHESES, type HypothesisId, type HypothesisKind } from './hypotheses.js'
import type { Perceived } from './perceived.js'

export interface BeliefTrackerOptions {
  /** Evidence loses half its weight after this long. */
  readonly halfLifeMs: number
  readonly maxEvidence: number
  /** Evidence lines per worker in the commander's prompt. */
  readonly linesPerWorker: number
}

const DEFAULT_BELIEF_OPTIONS: BeliefTrackerOptions = Object.freeze({
  halfLifeMs: 20 * 60_000,
  maxEvidence: 400,
  linesPerWorker: 3,
})

export interface BeliefTracker {
  perceive(p: Perceived): void
  /** Decayed score per hypothesis for one worker. */
  scores(agent: string, now: number): Readonly<Record<HypothesisId, number>>
  beliefs(now: number): Readonly<Record<string, Belief>>
  /** The strongest evidence per worker, as lines for the commander's prompt. */
  evidenceLines(now: number): readonly string[]
}

const decay = (age: number, halfLife: number) => 0.5 ** (Math.max(0, age) / halfLife)

/** The best guess of one kind and how sure it is (0..1): its share of the positive scores, damped. */
function bestOf(scores: Readonly<Record<HypothesisId, number>>, kind: HypothesisKind) {
  const ofKind = HYPOTHESES.filter((h) => h.kind === kind).map((h) => ({ h, score: scores[h.id] }))
  const positive = ofKind.filter((x) => x.score > 0)
  const best = [...positive].sort((a, b) => b.score - a.score)[0]
  if (!best) return null
  const total = positive.reduce((sum, x) => sum + x.score, 0)
  return { hypothesis: best.h, confidence: (best.score / total) * (best.score / (best.score + 1)) }
}

export function createBeliefTracker(options: Partial<BeliefTrackerOptions> = {}): BeliefTracker {
  const o = { ...DEFAULT_BELIEF_OPTIONS, ...options }
  let evidence: readonly Evidence[] = []

  const of = (agent: string) => evidence.filter((e) => e.agent === agent)

  function scores(agent: string, now: number) {
    const totals = Object.fromEntries(HYPOTHESES.map((h) => [h.id, 0])) as Record<HypothesisId, number>
    for (const e of of(agent)) totals[e.hypothesis] += e.weight * decay(now - e.at, o.halfLifeMs)
    return totals
  }

  function strongest(agent: string, now: number) {
    const weight = (e: Evidence) => Math.abs(e.weight) * decay(now - e.at, o.halfLifeMs)
    return [...of(agent)].sort((a, b) => weight(b) - weight(a)).slice(0, o.linesPerWorker)
  }

  /** What sets a worker apart: its score minus the team's mean, so behaviour everyone shows says little. */
  function contrast(agent: string, now: number) {
    const team = agents().map((a) => scores(a, now))
    const own = scores(agent, now)
    if (team.length < 2) return own
    const mean = (id: HypothesisId) => team.reduce((sum, t) => sum + t[id], 0) / team.length
    return Object.fromEntries(HYPOTHESES.map((h) => [h.id, own[h.id] - mean(h.id)])) as Record<
      HypothesisId,
      number
    >
  }

  function belief(agent: string, now: number): Belief {
    const s = contrast(agent, now)
    const trait = bestOf(s, 'trait')
    const motive = bestOf(s, 'motive')
    const guess = [trait?.hypothesis.label, motive?.hypothesis.label].filter(Boolean).join('; ') || 'unknown'
    const confidence = Math.max(trait?.confidence ?? 0, motive?.confidence ?? 0)
    const why = strongest(agent, now)
      .map((e) => e.text)
      .join('; ')
    return { guess, confidence: Math.round(confidence * 100) / 100, evidence: why }
  }

  const agents = () => [...new Set(evidence.map((e) => e.agent))]

  return Object.freeze({
    perceive(p: Perceived) {
      evidence = [...evidence, ...evidenceOf(p)].slice(-o.maxEvidence)
    },
    scores,
    beliefs: (now: number) => Object.fromEntries(agents().map((a) => [a, belief(a, now)])),
    evidenceLines: (now: number) =>
      agents().flatMap((a) => strongest(a, now).map((e) => `${e.weight > 0 ? '+' : '-'} ${e.text}`)),
  })
}
