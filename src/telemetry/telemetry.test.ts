import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRunLog } from './run-log.js'
import { latestRunLog, parseEvents, readEvents } from './read-events.js'

const fakeClock = (start: number) => {
  let now = start
  return { now: () => now, sleep: () => Promise.resolve(), advance: (ms: number) => (now += ms) }
}

const dirs: string[] = []
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mas-telemetry-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  dirs.splice(0).forEach((d) => {
    fs.rmSync(d, { recursive: true, force: true })
  })
})

describe('createRunLog', () => {
  it('writes events with run time and notifies subscribers', () => {
    const clock = fakeClock(1_000_000)
    const log = createRunLog({ logDir: tempDir(), clock })
    const seen: string[] = []
    const unsubscribe = log.subscribe((e) => seen.push(e.kind))
    clock.advance(250)
    const event = log.record('speech', { agent: 'Bram', kind: 'ignored' })
    unsubscribe()
    log.record('gm', { text: 'after unsubscribe' })

    expect(event).toMatchObject({ agent: 'Bram', t: 250, kind: 'speech' })
    expect(Object.isFrozen(event)).toBe(true)
    expect(seen).toEqual(['speech'])
    expect(readEvents(log.logFile).map((e) => e.kind)).toEqual(['speech', 'gm'])
  })

  it('writes to a fixed file name when one is given', () => {
    const dir = tempDir()
    const log = createRunLog({ logDir: dir, clock: fakeClock(0), fileName: 'events.jsonl' })
    log.record('gm', { text: 'hello' })
    expect(log.logFile).toBe(path.join(dir, 'events.jsonl'))
    expect(readEvents(log.logFile)).toHaveLength(1)
  })

  it('reports write errors and still delivers the event', () => {
    const dir = tempDir()
    const errors: unknown[] = []
    const log = createRunLog({ logDir: dir, clock: fakeClock(0), onWriteError: (e) => errors.push(e) })
    fs.mkdirSync(log.logFile)
    const seen: string[] = []
    log.subscribe((e) => seen.push(e.kind))
    log.record('error', { message: 'x' })
    expect(errors).toHaveLength(1)
    expect(seen).toEqual(['error'])
  })
})

describe('reading logs', () => {
  it('parses JSONL and rejects malformed events', () => {
    expect(parseEvents('{"t":1,"kind":"gm","text":"hi"}\n\n')).toEqual([{ t: 1, kind: 'gm', text: 'hi' }])
    expect(() => parseEvents('{"kind":"gm"}')).toThrow(/line 1/)
  })

  it('finds the newest run log', () => {
    const dir = tempDir()
    expect(latestRunLog(path.join(dir, 'missing'))).toBeNull()
    fs.writeFileSync(path.join(dir, 'run-a.jsonl'), '')
    fs.writeFileSync(path.join(dir, 'other.txt'), '')
    const newer = path.join(dir, 'run-b.jsonl')
    fs.writeFileSync(newer, '')
    fs.utimesSync(newer, new Date(), new Date(Date.now() + 10_000))
    expect(latestRunLog(dir)).toBe(newer)
  })
})
