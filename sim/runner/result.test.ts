import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RunResultSchema } from '../../src/contracts/index.js'
import { createRunLog } from '../../src/telemetry/index.js'
import { createFakeClock } from './__fixtures__/fakes.js'
import { buildResult, errorEnd, writeResult, type ResultInputs } from './result.js'
import { trackRun } from './tracker.js'

const base: ResultInputs = {
  runId: 'craft-planks-20261206-183005-ab12',
  scenario: { id: 'craft-planks', kind: 'skill' },
  variant: 'baseline',
  seed: 7,
  world: { id: 'local', seed: null },
  end: { status: 'passed', reason: 'success predicate' },
  startedAtMs: Date.UTC(2026, 11, 6, 18, 30, 5),
  endedAtMs: Date.UTC(2026, 11, 6, 18, 30, 15),
  gameMinutes: 0.5,
  milestones: [{ id: 'logs', gameMs: 500 }],
  deaths: 0,
  assists: 0,
  checkpoint: null,
}

describe('buildResult', () => {
  it('fills the contract fields', () => {
    const result = buildResult(base)
    expect(result.wallMs).toBe(10_000)
    expect(result.startedAt).toBe('2026-12-06T18:30:05.000Z')
    expect(result.status).toBe('passed')
    expect(result.seed).toBe(7)
    expect(RunResultSchema.safeParse(result).success).toBe(true)
  })
  it('never reports a negative duration', () => {
    expect(buildResult({ ...base, endedAtMs: base.startedAtMs - 5 }).wallMs).toBe(0)
  })
  it('builds error ends', () => {
    expect(buildResult({ ...base, end: errorEnd('no server') }).status).toBe('error')
  })
})

describe('writeResult', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'result-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })
  it('writes result.json that parses back', async () => {
    const result = buildResult(base)
    const file = await writeResult(dir, result)
    expect(path.basename(file)).toBe('result.json')
    expect(RunResultSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')))).toEqual(result)
  })
})

describe('trackRun', () => {
  it('collects milestones (first time only) and assists from the event stream', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tracker-'))
    const log = createRunLog({ logDir: dir, clock: createFakeClock(), fileName: 'events.jsonl' })
    const tracker = trackRun(log)
    log.record('milestone', { id: 'm1', gameMs: 10 })
    log.record('milestone', { id: 'm1', gameMs: 99 })
    log.record('milestone', { id: 'm2', gameMs: 20 })
    log.record('milestone', { gameMs: 'bad' })
    log.record('gm.assist', { text: 'gave 7 rods' })
    log.record('speech', {})
    expect(tracker.milestones()).toEqual([
      { id: 'm1', gameMs: 10 },
      { id: 'm2', gameMs: 20 },
    ])
    expect(tracker.reached().has('m2')).toBe(true)
    expect(tracker.assists()).toBe(1)
    tracker.dispose()
    log.record('gm.assist', { text: 'again' })
    expect(tracker.assists()).toBe(1)
    await log.close() // the async append must be done before the temp dir goes away
    await fs.rm(dir, { recursive: true, force: true })
  })
})
