import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Clock } from '../../src/runtime/index.js'
import { createCollector } from './collector.js'

let dir: string
let now: number
const clock: Clock = { now: () => now, sleep: () => new Promise<void>(() => undefined) }

const line = (t: number, kind: string, data: Record<string, unknown> = {}) =>
  `${JSON.stringify({ ...data, t, kind })}\n`
const runDir = (id: string) => path.join(dir, id)
const events = (id: string) => path.join(runDir(id), 'events.jsonl')

function newRun(id: string, text = '') {
  fs.mkdirSync(runDir(id), { recursive: true })
  fs.writeFileSync(events(id), text)
}

const start = (id: string) =>
  line(0, 'run.start', { runId: id, scenario: 'iron', kind: 'task', variant: 'baseline', seed: 1 })

const resultJson = (id: string, startedAt: string) =>
  JSON.stringify({
    runId: id,
    scenario: 'iron',
    kind: 'task',
    seed: 1,
    status: 'passed',
    reason: 'done',
    startedAt,
    endedAt: '2026-12-01T10:05:00.000Z',
    wallMs: 300_000,
    gameMinutes: 5,
  })

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-collector-'))
  now = Date.now()
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('collector', () => {
  it('returns nothing for a missing runs folder and ignores files, batch folders and odd names', async () => {
    const collector = createCollector({ runsDir: path.join(dir, 'missing'), clock })
    expect(await collector.pollOnce()).toBe(false)
    expect(collector.summaries()).toEqual([])
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'x')
    fs.mkdirSync(path.join(dir, '.hidden'))
    fs.mkdirSync(path.join(dir, 'has space'))
    fs.mkdirSync(path.join(dir, 'batch-20261206-195323'))
    fs.writeFileSync(path.join(dir, 'batch-20261206-195323', 'batch.json'), '{}')
    const real = createCollector({ runsDir: dir, clock })
    await real.pollOnce()
    expect(real.summaries()).toEqual([])
  })

  it('tails new events incrementally and reports a change only when there is one', async () => {
    newRun('a', start('a'))
    const collector = createCollector({ runsDir: dir, clock })
    const seen: number[] = []
    collector.subscribe((s) => seen.push(s.length))
    expect(await collector.pollOnce()).toBe(true)
    expect(collector.get('a')).toMatchObject({ scenario: 'iron', status: 'running', eventCount: 1 })
    expect(await collector.pollOnce()).toBe(false)
    fs.appendFileSync(events('a'), line(5, 'milestone', { id: 'M0', gameMs: 100 }))
    expect(await collector.pollOnce()).toBe(true)
    expect(collector.get('a')?.milestones).toEqual([{ id: 'M0', gameMs: 100 }])
    expect(seen).toEqual([1, 1])
  })

  it('waits for the end of a half-written line', async () => {
    newRun('a', start('a') + '{"t":5,"kind":"mile')
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    expect(collector.get('a')?.eventCount).toBe(1)
    fs.appendFileSync(events('a'), 'stone","id":"M1","gameMs":9}\n')
    await collector.pollOnce()
    expect(collector.get('a')?.milestones).toEqual([{ id: 'M1', gameMs: 9 }])
    expect(collector.get('a')?.problem).toBeNull()
  })

  it('reports damaged lines as a problem without losing the good ones', async () => {
    newRun('a', `${start('a')}not json\n${line(3, 'death', { agent: 'Bram', cause: 'lava' })}`)
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    expect(collector.get('a')).toMatchObject({ deaths: 1, problem: '1 unreadable line(s) in events.jsonl' })
  })

  it('reads result.json when it appears and ignores a broken one until it is fixed', async () => {
    newRun('a', start('a'))
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    expect(collector.get('a')?.status).toBe('running')
    fs.writeFileSync(path.join(runDir('a'), 'result.json'), '{"runId": "a", ')
    await collector.pollOnce()
    expect(collector.get('a')).toMatchObject({
      status: 'running',
      problem: 'result.json is not valid JSON (yet)',
    })
    fs.writeFileSync(path.join(runDir('a'), 'result.json'), '{"runId":"a"}')
    await collector.pollOnce()
    expect(collector.get('a')?.problem).toMatch(/result\.json is not valid/)
    fs.writeFileSync(path.join(runDir('a'), 'result.json'), resultJson('a', '2026-12-01T10:00:00.000Z'))
    await collector.pollOnce()
    expect(collector.get('a')).toMatchObject({ status: 'passed', elapsedMs: 300_000, problem: null })
  })

  it('lists running runs first, then finished ones newest first', async () => {
    newRun('old-done', start('x'))
    fs.writeFileSync(
      path.join(runDir('old-done'), 'result.json'),
      resultJson('old-done', '2026-12-01T09:00:00.000Z'),
    )
    newRun('new-done', start('x'))
    fs.writeFileSync(
      path.join(runDir('new-done'), 'result.json'),
      resultJson('new-done', '2026-12-01T11:00:00.000Z'),
    )
    newRun('live', start('live'))
    newRun('aaa-live', start('aaa-live'))
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    expect(collector.summaries().map((s) => s.id)).toEqual(['aaa-live', 'live', 'new-done', 'old-done'])
  })

  it('estimates a live run start from its last event and keeps elapsed time moving', async () => {
    newRun('a', start('a') + line(30_000, 'speech', { agent: 'Bram', text: 'hi' }))
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    const mtime = fs.statSync(events('a')).mtimeMs
    expect(collector.get('a')?.startedAtMs).toBe(mtime - 30_000)
    now = mtime + 10_000
    await collector.pollOnce()
    expect(collector.get('a')?.elapsedMs).toBe(40_000)
  })

  it('starts over when a log is replaced by a shorter one, and drops removed runs', async () => {
    newRun(
      'a',
      start('a') +
        line(1, 'death', { agent: 'Bram', cause: 'x' }) +
        line(2, 'death', { agent: 'Bram', cause: 'y' }),
    )
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    expect(collector.get('a')?.deaths).toBe(2)
    fs.writeFileSync(events('a'), start('a'))
    await collector.pollOnce()
    expect(collector.get('a')).toMatchObject({ deaths: 0, eventCount: 1 })
    fs.rmSync(runDir('a'), { recursive: true })
    await collector.pollOnce()
    expect(collector.summaries()).toEqual([])
  })

  it('shows a folder without a log as a run with no events', async () => {
    fs.mkdirSync(runDir('empty'))
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    expect(collector.get('empty')).toMatchObject({ scenario: null, status: 'running', eventCount: 0 })
  })

  it('stops polling on close', async () => {
    const collector = createCollector({
      runsDir: dir,
      clock: { now: () => now, sleep: () => Promise.resolve() },
      pollMs: 1,
    })
    collector.start()
    await collector.close()
    newRun('late', start('late'))
    expect(collector.get('late')).toBeUndefined()
  })
})
