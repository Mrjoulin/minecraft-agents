import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkpointId, captureCheckpoint, loadCheckpoint, type CaptureOptions } from './checkpoints.js'
import { createFakeConsole } from './__fixtures__/fakes.js'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'checkpoint-'))
  await fs.mkdir(path.join(dir, 'server', 'world'), { recursive: true })
  await fs.writeFile(path.join(dir, 'server', 'world', 'level.dat'), 'level')
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

function options(over: Partial<CaptureOptions> = {}): CaptureOptions {
  const stored: string[] = []
  return {
    console: createFakeConsole((c) => (c === 'save-all flush' ? 'Saved the game' : '')),
    serverFolder: path.join(dir, 'server'),
    flavour: 'vanilla',
    checkpointsDir: path.join(dir, 'checkpoints'),
    id: 'run-1-manual-1',
    sourceRun: 'run-1',
    milestone: null,
    gameMinutes: 2,
    createdAtMs: Date.UTC(2026, 11, 6),
    inventories: { Bob: { oak_log: 2 } },
    store: {
      capture: (d) => {
        stored.push(d)
        return fs.writeFile(path.join(d, 'memory.json'), '{}')
      },
      restore: () => Promise.resolve(),
    },
    cloneFolder: async (from, to) => {
      await fs.cp(from, to, { recursive: true })
      return { method: 'copy' }
    },
    ...over,
  }
}

describe('checkpointId', () => {
  it('names the run, the milestone and a counter', () => {
    expect(checkpointId('r', 'm3', 2)).toBe('r-m3-2')
    expect(checkpointId('r', null, 1)).toBe('r-manual-1')
  })
})

describe('captureCheckpoint', () => {
  it('saves, copies the world, lets the store write, and turns saving back on', async () => {
    const o = options()
    const result = await captureCheckpoint(o)
    expect(result.ok && result.checkpoint.inventories).toEqual({ Bob: { oak_log: 2 } })
    const root = path.join(dir, 'checkpoints', 'run-1-manual-1')
    expect(await fs.readFile(path.join(root, 'world', 'level.dat'), 'utf8')).toBe('level')
    expect(await fs.readFile(path.join(root, 'agents', 'memory.json'), 'utf8')).toBe('{}')
    expect(JSON.parse(await fs.readFile(path.join(root, 'checkpoint.json'), 'utf8'))).toMatchObject({
      id: 'run-1-manual-1',
      sourceRun: 'run-1',
      gameMinutes: 2,
    })
    expect((o.console as ReturnType<typeof createFakeConsole>).sent).toEqual([
      'save-off',
      'save-all flush',
      'save-on',
    ])
  })
  it('refuses to overwrite an existing checkpoint', async () => {
    await captureCheckpoint(options())
    const again = await captureCheckpoint(options())
    expect(!again.ok && again.message).toContain('already exists')
  })
  it('fails, but still turns saving on, when the server does not confirm the save', async () => {
    const console_ = createFakeConsole()
    const result = await captureCheckpoint(options({ console: console_ }))
    expect(!result.ok && result.message).toContain('did not confirm')
    expect(console_.sent.at(-1)).toBe('save-on')
  })
  it('fails, but still turns saving on, when copying breaks', async () => {
    const console_ = createFakeConsole((c) => (c === 'save-all flush' ? 'Saved the game' : ''))
    const result = await captureCheckpoint(
      options({ console: console_, cloneFolder: () => Promise.reject(new Error('disk full')) }),
    )
    expect(!result.ok && result.message).toContain('disk full')
    expect(console_.sent.at(-1)).toBe('save-on')
  })
})

describe('loadCheckpoint', () => {
  it('reads a captured checkpoint', async () => {
    await captureCheckpoint(options())
    const loaded = await loadCheckpoint(path.join(dir, 'checkpoints'), 'run-1-manual-1')
    expect(loaded.ok && Object.keys(loaded.checkpoint.inventories)).toEqual(['Bob'])
    expect(loaded.ok && loaded.worldDir).toBe(path.join(dir, 'checkpoints', 'run-1-manual-1', 'world'))
  })
  it('reports a missing, unreadable or invalid checkpoint', async () => {
    const root = path.join(dir, 'checkpoints')
    await fs.mkdir(path.join(root, 'broken'), { recursive: true })
    await fs.writeFile(path.join(root, 'broken', 'checkpoint.json'), '{nope')
    await fs.mkdir(path.join(root, 'invalid'), { recursive: true })
    await fs.writeFile(path.join(root, 'invalid', 'checkpoint.json'), '{}')
    for (const id of ['missing', 'broken', 'invalid']) expect((await loadCheckpoint(root, id)).ok).toBe(false)
  })
})
