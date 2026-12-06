import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EVENT_KINDS, RunResultSchema, checkEventPayload } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import { parseEvents } from '../../src/telemetry/index.js'
import { createCollector } from './collector.js'
import { createFakeRuns } from './fake-runs.js'

let dir: string
let clock: Clock

function seededRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296
    return state / 4_294_967_296
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-fake-'))
  clock = { now: () => Date.now(), sleep: () => Promise.resolve() }
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('createFakeRuns', () => {
  it('creates seven runs, two of them already finished, that the collector can read', async () => {
    const fake = createFakeRuns({ runsDir: dir, clock, random: seededRandom(1) })
    expect(fake.runIds).toHaveLength(7)
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    const status = collector.summaries().map((s) => s.status)
    expect(status.filter((s) => s === 'running')).toHaveLength(5)
    expect(status.filter((s) => s !== 'running')).toHaveLength(2)
    const result = RunResultSchema.parse(
      JSON.parse(fs.readFileSync(path.join(dir, 'demo-iron-tools-1', 'result.json'), 'utf8')),
    )
    expect(result.status).toBe('passed')
  })

  it('writes events that follow the event contract', () => {
    createFakeRuns({ runsDir: dir, clock, random: seededRandom(2) })
    const known = new Set<string>(EVENT_KINDS)
    for (const id of fs.readdirSync(dir)) {
      const events = parseEvents(fs.readFileSync(path.join(dir, id, 'events.jsonl'), 'utf8'))
      expect(events.length).toBeGreaterThan(10)
      for (const event of events) {
        expect(known.has(event.kind)).toBe(true)
        expect(checkEventPayload(event.kind as (typeof EVENT_KINDS)[number], event)).toEqual({ ok: true })
      }
    }
  })

  it('keeps appending to running runs and shows the planted alerts', async () => {
    const fake = createFakeRuns({ runsDir: dir, clock, random: seededRandom(3) })
    for (let i = 0; i < 4; i++) fake.step()
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    const kinds = new Set(collector.summaries().flatMap((s) => s.alerts.map((a) => a.kind)))
    expect(kinds).toEqual(new Set(['stuck', 'death', 'repeated-failure', 'llm-error']))
  })

  it('ends the last run with a timeout result after enough steps', async () => {
    const fake = createFakeRuns({ runsDir: dir, clock, random: seededRandom(4) })
    for (let i = 0; i < 30; i++) fake.step()
    const collector = createCollector({ runsDir: dir, clock })
    await collector.pollOnce()
    expect(collector.get('demo-blaze-rods-6')?.status).toBe('timeout')
  })
})
