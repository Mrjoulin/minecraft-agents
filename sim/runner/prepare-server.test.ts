import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureCheckpoint } from './checkpoints.js'
import { createFakeConsole } from './__fixtures__/fakes.js'
import { prepareServerFolder, type PrepareOptions } from './prepare-server.js'

let dir: string
const copy: PrepareOptions['cloneFolder'] = async (from, to) => {
  await fs.cp(from, to, { recursive: true })
  return { method: 'copy' }
}

async function write(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prepare-'))
  await write(path.join(dir, 'template', 'world-src', 'level.dat'), 'overworld')
  await write(path.join(dir, 'template', 'world-src_nether', 'level.dat'), 'nether')
  await write(path.join(dir, 'template', 'world-src_the_end', 'level.dat'), 'end')
  await write(path.join(dir, 'template', 'server', 'cache', 'patched.jar'), 'patched')
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

function options(flavour: 'vanilla' | 'paper'): PrepareOptions {
  return {
    serverFolder: path.join(dir, 'run', 'server'),
    templateServerDir: path.join(dir, 'template', 'server'),
    worldSource: path.join(dir, 'template', 'world-src'),
    server: { flavour, jarPath: path.join(dir, 'x.jar') },
    ports: { game: 25630, rcon: 25631 },
    rconPassword: 'not-a-real-password',
    cloneFolder: copy,
  }
}

describe('prepareServerFolder', () => {
  it('prepares a vanilla folder: one world, no Paper files', async () => {
    const result = await prepareServerFolder(options('vanilla'))
    expect(result.ok).toBe(true)
    const names = (await fs.readdir(path.join(dir, 'run', 'server'))).sort()
    expect(names).toEqual(['eula.txt', 'server.properties', 'world'])
  })

  it('prepares a Paper folder: three worlds, config files and the linked cache', async () => {
    const result = await prepareServerFolder(options('paper'))
    expect(result.ok).toBe(true)
    const run = path.join(dir, 'run', 'server')
    expect(await fs.readFile(path.join(run, 'world', 'level.dat'), 'utf8')).toBe('overworld')
    expect(await fs.readFile(path.join(run, 'world_nether', 'level.dat'), 'utf8')).toBe('nether')
    expect(await fs.readFile(path.join(run, 'world_the_end', 'level.dat'), 'utf8')).toBe('end')
    expect(await fs.readFile(path.join(run, 'config', 'paper-global.yml'), 'utf8')).toContain('timings')
    expect(await fs.readFile(path.join(run, 'bukkit.yml'), 'utf8')).toContain('connection-throttle: -1')
    expect(await fs.readFile(path.join(run, 'cache', 'patched.jar'), 'utf8')).toBe('patched')
  })

  it('replaces folders left from an earlier attempt', async () => {
    const run = path.join(dir, 'run', 'server')
    await write(path.join(run, 'world_nether', 'old.dat'), 'old')
    await prepareServerFolder(options('paper'))
    expect(await fs.readdir(path.join(run, 'world_nether'))).toEqual(['level.dat'])
  })

  it('reports a missing world source instead of throwing', async () => {
    const result = await prepareServerFolder({
      ...options('paper'),
      worldSource: path.join(dir, 'template', 'nope'),
    })
    expect(result).toMatchObject({ ok: false })
  })
})

describe('captureCheckpoint on Paper', () => {
  it('saves all three world folders and restores them from the checkpoint', async () => {
    await prepareServerFolder(options('paper'))
    const serverFolder = path.join(dir, 'run', 'server')
    const checkpointsDir = path.join(dir, 'checkpoints')
    const captured = await captureCheckpoint({
      console: createFakeConsole((c) => (c === 'save-all flush' ? 'Saved the game' : '')),
      serverFolder,
      flavour: 'paper',
      checkpointsDir,
      id: 'run-1-manual-1',
      sourceRun: 'run-1',
      milestone: null,
      gameMinutes: 1,
      createdAtMs: Date.UTC(2026, 11, 6),
      inventories: {},
      store: { capture: () => Promise.resolve(), restore: () => Promise.resolve() },
      cloneFolder: copy,
    })
    expect(captured.ok).toBe(true)
    const saved = path.join(checkpointsDir, 'run-1-manual-1')
    expect((await fs.readdir(saved)).sort()).toEqual([
      'agents',
      'checkpoint.json',
      'world',
      'world_nether',
      'world_the_end',
    ])
    const restored = await prepareServerFolder({
      ...options('paper'),
      serverFolder: path.join(dir, 'again', 'server'),
      worldSource: path.join(saved, 'world'),
    })
    expect(restored.ok).toBe(true)
    expect(await fs.readFile(path.join(dir, 'again', 'server', 'world_the_end', 'level.dat'), 'utf8')).toBe(
      'end',
    )
  })
})
