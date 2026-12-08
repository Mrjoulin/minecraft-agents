import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseReportArgs } from './args.js'
import { formatReport, table } from './format.js'
import { buildReport } from './report.js'
import { computeRunMetrics } from './run-metrics.js'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-report-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

type Ev = Record<string, unknown> & { t: number; kind: string }

/** Writes a run folder; `status` null leaves out result.json (an unfinished run). */
function writeRun(id: string, variant: string, status: 'passed' | 'failed' | null, events: Ev[]) {
  writeRunIn({ id, variant, status, events, world: null })
}

interface RunSpec {
  readonly id: string
  readonly variant: string
  readonly status: 'passed' | 'failed' | null
  readonly events: Ev[]
  readonly world: string | null
}

function writeRunIn({ id, variant, status, events, world }: RunSpec) {
  const runDir = path.join(dir, id)
  fs.mkdirSync(runDir)
  const start = {
    t: 0,
    kind: 'run.start',
    runId: id,
    scenario: 'iron',
    scenarioKind: 'task',
    variant,
    seed: null,
    world,
  }
  fs.writeFileSync(
    path.join(runDir, 'events.jsonl'),
    [start, ...events].map((e) => JSON.stringify(e)).join('\n') + '\n',
  )
  if (status === null) return
  const result = {
    runId: id,
    scenario: 'iron',
    kind: 'task',
    variant,
    world,
    worldSeed: world === 'pool-1' ? '8363883376303312479' : null,
    status,
    reason: status,
    startedAt: '2026-12-07T10:00:00.000Z',
    endedAt: '2026-12-07T10:10:00.000Z',
    wallMs: 600_000,
    gameMinutes: 10,
    milestones: status === 'passed' ? [{ id: 'iron', gameMs: 300_000 }] : [],
  }
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result))
}

const skill = (agent: string, from: number, to: number, ok = true): Ev[] => [
  { t: from, kind: 'skill.start', agent, skill: 'mine', args: {} },
  { t: to, kind: 'skill.end', agent, skill: 'mine', ok, code: ok ? null : 'NO_PATH', took: to - from },
]

describe('per-run metrics', () => {
  it('folds idle share, parallelism, LLM latency and milestones from the log', async () => {
    writeRun('r1', 'baseline', 'passed', [
      ...skill('Odo', 0, 8_000),
      ...skill('Bram', 0, 4_000),
      { t: 9_000, kind: 'llm', agent: 'Odo', model: 'm', mode: 'live', ms: 1_000, tokens: 300 },
      { t: 10_000, kind: 'milestone', id: 'iron', gameMs: 300_000 },
    ])
    const report = await buildReport([dir], 'variant')
    const run = report.runs[0]
    expect(run?.milestones).toEqual([{ id: 'iron', gameMin: 5 }])
    expect(run?.llm).toMatchObject({ calls: 1, tokens: 300, p95Ms: 1_000 })
    // Odo busy 9 of 10 s, Bram 4 of 10 s: mean idle share (0.1 + 0.6) / 2.
    expect(run?.idleShare).toBeCloseTo(0.35, 5)
    expect(run?.parallelism).toBeCloseTo(1.2, 5)
  })

  it('treats a passed run with a Game Master assist as no success', () => {
    const metrics = computeRunMetrics({
      runId: 'a',
      dir,
      events: [{ t: 1, kind: 'gm.assist', text: 'gave rods', milestone: null }],
      badEventLines: 0,
      result: null,
    })
    expect(metrics).toMatchObject({ success: false, assisted: true, assists: 1, idleShare: null })
  })

  it('folds the persona reveal into guess hits', () => {
    const rows = [
      {
        name: 'Bram',
        trait: 'diligent',
        motive: 'mostDiamonds',
        guess: 'efficient',
        score: { trait: true, motive: false },
      },
      {
        name: 'Lina',
        trait: 'nyctophobic',
        motive: 'hoarder',
        guess: 'dark',
        score: { trait: true, motive: true },
      },
      {
        name: 'Odo',
        trait: 'animalLover',
        motive: 'bestArmor',
        guess: '',
        score: { trait: false, motive: false },
      },
    ]
    const metrics = computeRunMetrics({
      runId: 'a',
      dir,
      events: [{ t: 60_000, kind: 'reveal', rows }],
      badEventLines: 0,
      result: null,
    })
    expect(metrics.reveal).toEqual({
      workers: 3,
      traitHits: 2,
      motiveHits: 1,
      traitShare: 2 / 3,
      motiveShare: 1 / 3,
    })
  })

  it('reads the last reveal and tolerates broken payloads', () => {
    const metrics = computeRunMetrics({
      runId: 'a',
      dir,
      events: [
        { t: 1, kind: 'reveal', rows: [{ name: 'X', score: { trait: true, motive: false } }] },
        { t: 2, kind: 'reveal', rows: [{ name: 'Y', score: { trait: false, motive: false } }] },
      ],
      badEventLines: 0,
      result: null,
    })
    expect(metrics.reveal).toEqual({ workers: 1, traitHits: 0, motiveHits: 0, traitShare: 0, motiveShare: 0 })
    const junk = computeRunMetrics({
      runId: 'b',
      dir,
      events: [{ t: 1, kind: 'reveal', rows: [{ name: 'Z' }, 7] }],
      badEventLines: 0,
      result: null,
    })
    expect(junk.reveal).toEqual({ workers: 1, traitHits: 0, motiveHits: 0, traitShare: 0, motiveShare: 0 })
    const broken = computeRunMetrics({
      runId: 'c',
      dir,
      events: [{ t: 1, kind: 'reveal', rows: 'not-a-list' }],
      badEventLines: 0,
      result: null,
    })
    expect(broken.reveal).toMatchObject({ workers: 0, traitShare: null, motiveShare: null })
    const none = computeRunMetrics({ runId: 'd', dir, events: [], badEventLines: 0, result: null })
    expect(none.reveal).toMatchObject({ workers: 0, traitShare: null, motiveShare: null })
  })
})

describe('cells and Wilson intervals', () => {
  it('groups by variant, flags small cells and counts unfinished runs as partial', async () => {
    for (let i = 0; i < 10; i++)
      writeRun(`a${i}`, 'async', i < 8 ? 'passed' : 'failed', skill('Odo', 0, 1_000))
    writeRun('b0', 'baseline', 'failed', [])
    writeRun('b1', 'baseline', null, [])
    const report = await buildReport([dir], 'variant')
    const cells = Object.fromEntries(report.cells.map((c) => [c.key, c]))
    expect(cells['async']).toMatchObject({ runs: 10, success: 8, tooFew: false })
    expect(cells['async']?.rate).toBeCloseTo(0.8)
    expect(cells['async']?.ci[0]).toBeCloseTo(0.49, 2)
    expect(cells['async']?.ci[1]).toBeCloseTo(0.943, 2)
    expect(cells['baseline']).toMatchObject({ runs: 1, partial: 1, tooFew: true })
    expect(report.problems.some((p) => p.reason.includes('no result.json'))).toBe(true)
  })

  it('skips unreadable event lines and still reports the run', async () => {
    writeRun('r1', 'baseline', 'passed', skill('Odo', 0, 1_000))
    fs.appendFileSync(path.join(dir, 'r1', 'events.jsonl'), '{"t": 5, "kind": \n')
    const report = await buildReport([dir], 'variant')
    expect(report.runs).toHaveLength(1)
    expect(report.problems.some((p) => p.reason.includes('unreadable'))).toBe(true)
  })

  it('medians the reveal shares over the runs that have one', async () => {
    const reveal = (name: string, trait: boolean, motive: boolean): Ev => ({
      t: 1,
      kind: 'reveal',
      rows: [{ name, trait: 't', motive: 'm', guess: '', score: { trait, motive } }],
    })
    writeRun('v0', 'baseline', 'passed', [reveal('A', true, true)])
    writeRun('v1', 'baseline', 'passed', [reveal('B', false, false)])
    writeRun('v2', 'baseline', 'failed', [])
    const report = await buildReport([dir], 'variant')
    expect(report.cells[0]).toMatchObject({ runs: 3, revealed: 2, revealTrait: 0.5, revealMotive: 0.5 })
  })
})

function inWorld(id: string, variant: string, status: 'passed' | 'failed', world: string) {
  writeRunIn({ id, variant, status, events: [], world })
}

describe('worlds', () => {
  it('groups by world and by world combined with variant or scenario', async () => {
    inWorld('a1', 'baseline', 'passed', 'pool-1')
    inWorld('a2', 'baseline', 'failed', 'pool-1')
    inWorld('b1', 'baseline', 'passed', 'pool-2')
    inWorld('c1', 'async', 'passed', 'pool-2')
    const byWorld = await buildReport([dir], 'world')
    expect(byWorld.cells.map((c) => [c.key, c.runs, c.success])).toEqual([
      ['pool-1', 2, 1],
      ['pool-2', 2, 2],
    ])
    const both = await buildReport([dir], 'variant+world')
    expect(both.cells.map((c) => c.key)).toEqual(['async / pool-2', 'baseline / pool-1', 'baseline / pool-2'])
    const all = await buildReport([dir], 'variant+scenario+world')
    expect(all.cells.map((c) => c.key)).toContain('baseline / iron / pool-1')
    const scenarioWorld = await buildReport([dir], 'scenario+world')
    expect(scenarioWorld.cells.map((c) => c.key)).toEqual(['iron / pool-1', 'iron / pool-2'])
  })

  it('files runs from before worlds were recorded under unknown', async () => {
    writeRun('old', 'baseline', 'passed', [])
    const report = await buildReport([dir], 'world')
    expect(report.cells.map((c) => c.key)).toEqual(['unknown'])
  })
})

describe('output and arguments', () => {
  it('prints aligned tables with dashes for missing metrics', async () => {
    writeRun('r1', 'baseline', 'passed', [])
    const text = formatReport(await buildReport([dir], 'scenario'))
    expect(text).toMatch(/1 finished runs by scenario/)
    expect(text).toMatch(/iron\s+1\s+100 %/)
    expect(text).toMatch(/\(too few\)/)
    expect(text).toMatch(/—/)
    expect(text).toMatch(/Persona reveal/)
    expect(text).toMatch(/iron\s+0\/1\s+—\s+—/)
    expect(table(['a', 'bb'], [['ccc', 'd']])).toBe('a    bb\nccc  d')
  })

  it('parses inputs, --by and --json and rejects bad options', () => {
    expect(parseReportArgs(['runs/x', '--by', 'scenario', '--json'])).toEqual({
      ok: true,
      inputs: ['runs/x'],
      by: 'scenario',
      json: true,
    })
    expect(parseReportArgs(['--by', 'colour', 'x'])).toMatchObject({ ok: false })
    expect(parseReportArgs(['x', '--by', 'scenario+world'])).toMatchObject({ ok: true, by: 'scenario+world' })
    expect(parseReportArgs(['--fast', 'x'])).toMatchObject({ ok: false })
    expect(parseReportArgs([])).toMatchObject({ ok: false })
  })
})
