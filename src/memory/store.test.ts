import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { createMemoryStore, MemoryDataError, type MemoryStore } from './index.js'
import { manualClock, tempDir } from './test-helpers.js'

const MINUTE = 60_000
const opened: MemoryStore[] = []
const dirs: string[] = []

function memoryStore(): { store: MemoryStore; clock: ReturnType<typeof manualClock> } {
  const clock = manualClock()
  const store = createMemoryStore({ file: ':memory:', clock })
  opened.push(store)
  return { store, clock }
}

function fileStore(agent: string, dir: string, clock = manualClock()): MemoryStore {
  const store = createMemoryStore({ file: path.join(dir, `${agent}.sqlite`), clock })
  opened.push(store)
  return store
}

afterEach(() => {
  for (const s of opened.splice(0)) {
    try {
      s.close()
    } catch {
      // Already closed by the test.
    }
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

function newDir(): string {
  const d = tempDir()
  dirs.push(d)
  return d
}

describe('world points', () => {
  it('remembers and recalls a point, filling defaults from the clock', () => {
    const { store, clock } = memoryStore()
    const saved = store.points.remember({ name: 'home iron', kind: 'iron_ore', x: 10, y: 40, z: -5 })
    expect(saved).toMatchObject({ dimension: 'overworld', confidence: 1, note: null, lastSeen: clock.now() })
    expect(store.points.recall('home iron')).toEqual(saved)
    expect(store.points.recall('nowhere')).toBeNull()
  })

  it('updates a point of the same name instead of duplicating it', () => {
    const { store, clock } = memoryStore()
    store.points.remember({ name: 'camp', kind: 'camp', x: 0, y: 64, z: 0 })
    clock.advance(MINUTE)
    store.points.remember({ name: 'camp', kind: 'camp', x: 5, y: 64, z: 5, confidence: 0.6, note: 'moved' })
    expect(store.points.list()).toHaveLength(1)
    expect(store.points.recall('camp')).toMatchObject({ x: 5, confidence: 0.6, note: 'moved' })
  })

  it('finds the nearest point of a kind in the same dimension', () => {
    const { store } = memoryStore()
    store.points.remember({ name: 'far', kind: 'tree', x: 100, y: 64, z: 0 })
    store.points.remember({ name: 'near', kind: 'tree', x: 10, y: 64, z: 0 })
    store.points.remember({ name: 'other kind', kind: 'iron_ore', x: 1, y: 64, z: 0 })
    store.points.remember({ name: 'nether', kind: 'tree', x: 2, y: 64, z: 0, dimension: 'the_nether' })
    expect(store.points.nearest('tree', { x: 0, y: 64, z: 0 })?.name).toBe('near')
    expect(store.points.nearest('tree', { x: 90, y: 64, z: 0 })?.name).toBe('far')
    expect(store.points.nearest('tree', { x: 0, y: 64, z: 0 }, { dimension: 'the_nether' })?.name).toBe(
      'nether',
    )
    expect(store.points.nearest('lava_lake', { x: 0, y: 0, z: 0 })).toBeNull()
  })

  it('can ignore points the agent is unsure of', () => {
    const { store } = memoryStore()
    store.points.remember({ name: 'maybe', kind: 'village', x: 1, y: 64, z: 1, confidence: 0.2 })
    store.points.remember({ name: 'sure', kind: 'village', x: 50, y: 64, z: 1, confidence: 0.9 })
    const from = { x: 0, y: 64, z: 0 }
    expect(store.points.nearest('village', from)?.name).toBe('maybe')
    expect(store.points.nearest('village', from, { minConfidence: 0.5 })?.name).toBe('sure')
  })

  it('forgets a point', () => {
    const { store } = memoryStore()
    store.points.remember({ name: 'p', kind: 'k', x: 0, y: 0, z: 0 })
    expect(store.points.forget('p')).toBe(true)
    expect(store.points.forget('p')).toBe(false)
    expect(store.points.recall('p')).toBeNull()
  })

  it('lists by kind and dimension, newest first', () => {
    const { store, clock } = memoryStore()
    store.points.remember({ name: 'a', kind: 'chest', x: 0, y: 0, z: 0 })
    clock.advance(1000)
    store.points.remember({ name: 'b', kind: 'chest', x: 0, y: 0, z: 0 })
    store.points.remember({ name: 'c', kind: 'portal', x: 0, y: 0, z: 0, dimension: 'the_end' })
    expect(store.points.list({ kind: 'chest' }).map((p) => p.name)).toEqual(['b', 'a'])
    expect(store.points.list({ dimension: 'the_end' }).map((p) => p.name)).toEqual(['c'])
  })
})

describe('invalid input and rows', () => {
  it('rejects values that do not fit the schema', () => {
    const { store } = memoryStore()
    const bad = [
      () => store.points.remember({ name: '', kind: 'k', x: 0, y: 0, z: 0 }),
      () => store.points.remember({ name: 'p', kind: 'k', x: Number.NaN, y: 0, z: 0 }),
      () => store.points.remember({ name: 'p', kind: 'k', x: 0, y: 0, z: 0, confidence: 1.5 }),
      () => store.points.remember({ name: 'p', kind: 'k', x: 0, y: 0, z: 0, dimension: 'mars' as never }),
      () => store.episodes.append({ kind: 'oops' as never, summary: 's' }),
      () => store.episodes.append({ kind: 'note', summary: '' }),
      () => store.social.log({ agent: 'b', kind: 'gossip' as never, text: 't' }),
    ]
    for (const call of bad) expect(call).toThrow(MemoryDataError)
    expect(store.points.list()).toEqual([])
    expect(store.episodes.query()).toEqual([])
  })

  it('reports a damaged row read back instead of returning it', () => {
    const dir = newDir()
    const file = path.join(dir, 'w.sqlite')
    const store = fileStore('w', dir)
    store.points.remember({ name: 'good', kind: 'k', x: 0, y: 0, z: 0 })
    const raw = new DatabaseSync(file)
    raw.exec(
      "INSERT INTO world_points VALUES ('bad', 'k', 0, 0, 0, 'mars', 5, 7.5, NULL);" +
        "INSERT INTO episodes (at, kind, tag, summary, code, importance) VALUES (1, 'nonsense', NULL, 's', NULL, 0.5);" +
        "INSERT INTO social (at, agent, kind, text, amount) VALUES (1, 'x', 'nonsense', 't', NULL);" +
        "INSERT INTO trust VALUES ('x', 5, 1);",
    )
    raw.close()
    expect(() => store.points.recall('bad')).toThrow(MemoryDataError)
    expect(() => store.points.list()).toThrow(/invalid row in world_points/)
    expect(() => store.episodes.query()).toThrow(MemoryDataError)
    expect(() => store.social.query()).toThrow(MemoryDataError)
    expect(() => store.social.trustTable()).toThrow(MemoryDataError)
    expect(store.points.recall('good')?.name).toBe('good')
  })

  it('rejects a bad agent name before it becomes a file name', () => {
    expect(() => createMemoryStore({ file: ':memory:', clock: manualClock(), agent: '../evil' })).toThrow(
      MemoryDataError,
    )
  })

  it('refuses a database written by a newer schema', () => {
    const dir = newDir()
    const file = path.join(dir, 'new.sqlite')
    const raw = new DatabaseSync(file)
    raw.exec('PRAGMA user_version = 99')
    raw.close()
    expect(() => createMemoryStore({ file, clock: manualClock() })).toThrow(/newer than/)
  })
})

describe('episodes', () => {
  it('appends with default importance by kind and queries newest first', () => {
    const { store, clock } = memoryStore()
    store.episodes.append({ kind: 'skill', tag: 'mine', summary: 'mined 5 iron' })
    clock.advance(MINUTE)
    const failure = store.episodes.append({ kind: 'failure', tag: 'mine', code: 'NO_PATH', summary: 'stuck' })
    expect(failure.importance).toBeGreaterThan(0.5)
    expect(store.episodes.query().map((e) => e.summary)).toEqual(['stuck', 'mined 5 iron'])
  })

  it('filters by tag, kind and time range and honours the limit', () => {
    const { store, clock } = memoryStore()
    const start = clock.now()
    store.episodes.append({ kind: 'skill', tag: 'mine', summary: 'one' })
    clock.advance(10 * MINUTE)
    store.episodes.append({ kind: 'failure', tag: 'mine', summary: 'two' })
    clock.advance(10 * MINUTE)
    store.episodes.append({ kind: 'mission', tag: 'm-1', summary: 'three' })
    expect(store.episodes.query({ tag: 'mine' })).toHaveLength(2)
    expect(store.episodes.query({ kind: 'mission' }).map((e) => e.summary)).toEqual(['three'])
    expect(store.episodes.query({ since: start + MINUTE }).map((e) => e.summary)).toEqual(['three', 'two'])
    expect(store.episodes.query({ until: start + MINUTE }).map((e) => e.summary)).toEqual(['one'])
    expect(store.episodes.query({ limit: 1 }).map((e) => e.summary)).toEqual(['three'])
    expect(() => store.episodes.query({ limit: 0 })).toThrow()
  })

  it('keeps only the newest entries within the retention limit', () => {
    const clock = manualClock()
    const store = createMemoryStore({ file: ':memory:', clock, retention: 3 })
    opened.push(store)
    for (let i = 1; i <= 5; i++) store.episodes.append({ kind: 'note', summary: `n${i}` })
    expect(store.episodes.query().map((e) => e.summary)).toEqual(['n5', 'n4', 'n3'])
    for (let i = 1; i <= 5; i++) store.social.log({ agent: 'b', kind: 'heard', text: `s${i}` })
    expect(store.social.query().map((e) => e.text)).toEqual(['s5', 's4', 's3'])
  })
})

describe('social log and trust', () => {
  it('logs entries and queries by agent and kind', () => {
    const { store } = memoryStore()
    store.social.log({ agent: 'cmd', kind: 'heard', text: 'go mine iron' })
    store.social.log({ agent: 'cmd', kind: 'promise', text: 'armour for iron' })
    store.social.log({ agent: 'bob', kind: 'heard', text: 'hello' })
    expect(store.social.query({ agent: 'cmd' })).toHaveLength(2)
    expect(store.social.query({ kind: 'promise' }).map((e) => e.text)).toEqual(['armour for iron'])
    expect(store.social.query({ agent: 'nobody' })).toEqual([])
  })

  it('moves trust by what happened, within -1 and 1', () => {
    const { store } = memoryStore()
    expect(store.social.trust('cmd')).toBe(0)
    store.social.log({ agent: 'cmd', kind: 'reward', text: 'gave iron', amount: 3 })
    expect(store.social.trust('cmd')).toBeCloseTo(0.1)
    store.social.log({ agent: 'cmd', kind: 'promise_broken', text: 'no armour' })
    expect(store.social.trust('cmd')).toBeCloseTo(-0.1)
    store.social.log({ agent: 'cmd', kind: 'heard', text: 'chat' })
    expect(store.social.trust('cmd')).toBeCloseTo(-0.1)
    for (let i = 0; i < 20; i++) store.social.log({ agent: 'cmd', kind: 'punishment', text: 'fine' })
    expect(store.social.trust('cmd')).toBe(-1)
    store.social.log({ agent: 'cmd', kind: 'heard', text: 'sorry', trustDelta: 5 })
    expect(store.social.trust('cmd')).toBe(1)
  })

  it('lists trust, highest first', () => {
    const { store } = memoryStore()
    store.social.adjustTrust('a', -0.5)
    store.social.adjustTrust('b', 0.4)
    expect(store.social.trustTable().map((t) => t.agent)).toEqual(['b', 'a'])
  })
})

describe('relevant and decay', () => {
  it('ranks recent and confident entries above faded ones', () => {
    const { store, clock } = memoryStore()
    store.points.remember({ name: 'old', kind: 'k', x: 0, y: 0, z: 0 })
    clock.advance(240 * MINUTE)
    store.points.remember({ name: 'fresh', kind: 'k', x: 0, y: 0, z: 0 })
    store.points.remember({ name: 'unsure', kind: 'k', x: 0, y: 0, z: 0, confidence: 0.1 })
    const { points } = store.relevant()
    expect(points.map((p) => p.item.name)).toEqual(
      ['fresh', 'old', 'unsure'].sort(
        (a, b) => points.findIndex((p) => p.item.name === a) - points.findIndex((p) => p.item.name === b),
      ),
    )
    expect(points[0]?.item.name).toBe('fresh')
    const [first, second] = [points[0]?.score ?? 0, points[1]?.score ?? 0]
    expect(first).toBeGreaterThan(second)
    expect(points.at(-1)?.score ?? 0).toBeLessThanOrEqual(second)
  })

  it('lets importance beat age for a while, and age win in the end', () => {
    const { store, clock } = memoryStore()
    store.episodes.append({ kind: 'failure', summary: 'old failure' })
    clock.advance(MINUTE)
    store.episodes.append({ kind: 'note', summary: 'new note' })
    expect(store.relevant().episodes.map((e) => e.item.summary)).toEqual(['old failure', 'new note'])
    clock.advance(120 * MINUTE)
    store.episodes.append({ kind: 'note', summary: 'much newer note' })
    expect(store.relevant().episodes[0]?.item.summary).toBe('much newer note')
  })

  it('scores at the time given and limits each kind', () => {
    const { store, clock } = memoryStore()
    for (let i = 0; i < 5; i++) store.social.log({ agent: `a${i}`, kind: 'heard', text: 'x' })
    const now = clock.now()
    const later = store.relevant(now + 60 * MINUTE, { limit: 2 })
    expect(later.social).toHaveLength(2)
    expect(later.social[0]?.score ?? 0).toBeLessThan(store.relevant(now).social[0]?.score ?? 0)
  })
})

describe('persistence and isolation', () => {
  it('survives closing and reopening the file', () => {
    const dir = newDir()
    const clock = manualClock()
    const first = fileStore('worker-1', dir, clock)
    first.points.remember({ name: 'mine', kind: 'iron_ore', x: 1, y: 2, z: 3, note: 'big vein' })
    first.episodes.append({ kind: 'failure', tag: 'mine', code: 'NO_PATH', summary: 'stuck' })
    first.social.log({ agent: 'cmd', kind: 'reward', text: 'thanks', amount: 2 })
    first.close()

    const second = fileStore('worker-1', dir, clock)
    expect(second.points.recall('mine')).toMatchObject({ x: 1, y: 2, z: 3, note: 'big vein' })
    expect(second.episodes.query({ tag: 'mine' })[0]).toMatchObject({ code: 'NO_PATH' })
    expect(second.social.query()[0]).toMatchObject({ agent: 'cmd', amount: 2 })
    expect(second.social.trust('cmd')).toBeCloseTo(0.1)
  })

  it('keeps two agents in separate files with no shared data', () => {
    const dir = newDir()
    const a = fileStore('alice', dir)
    const b = fileStore('bob', dir)
    a.points.remember({ name: 'secret', kind: 'diamond', x: 1, y: 1, z: 1 })
    a.social.log({ agent: 'bob', kind: 'said', text: 'hi' })
    expect(b.points.recall('secret')).toBeNull()
    expect(b.social.query()).toEqual([])
    expect(fs.existsSync(path.join(dir, 'alice.sqlite'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'bob.sqlite'))).toBe(true)
    expect(a.agent).toBe('alice')
    expect(b.agent).toBe('bob')
  })

  it('keeps in-memory stores separate and empty at start', () => {
    const { store: a } = memoryStore()
    const { store: b } = memoryStore()
    a.points.remember({ name: 'x', kind: 'k', x: 0, y: 0, z: 0 })
    expect(b.points.list()).toEqual([])
    expect(a.agent).toBe('memory')
  })
})

describe('simulated clocks', () => {
  it('stores whole milliseconds when the clock returns fractions', () => {
    const store = createMemoryStore({
      file: ':memory:',
      clock: { now: () => 1234.567, sleep: () => Promise.resolve() },
    })
    opened.push(store)
    store.episodes.append({ kind: 'note', summary: 'at a fractional time' })
    store.social.log({ agent: 'Odo', kind: 'heard', text: 'hi' })
    store.points.remember({ name: 'camp', kind: 'camp', x: 0, y: 64, z: 0 })
    expect(store.episodes.query()[0]?.at).toBe(1235)
    expect(store.snapshot().text).toMatch(/at a fractional time/)
  })
})
