import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cloneWorld, worldClonePlan } from './world-layout.js'

describe('worldClonePlan', () => {
  it('has one folder for vanilla', () => {
    expect(worldClonePlan('vanilla', '/t/world-backup', '/r/server/world')).toEqual([
      { from: '/t/world-backup', to: '/r/server/world', optional: false },
    ])
  })
  it('has the three Paper folders, the main one first and required', () => {
    expect(worldClonePlan('paper', '/t/world-backup', '/r/server/world')).toEqual([
      { from: '/t/world-backup', to: '/r/server/world', optional: false },
      { from: '/t/world-backup_nether', to: '/r/server/world_nether', optional: true },
      { from: '/t/world-backup_the_end', to: '/r/server/world_the_end', optional: true },
    ])
  })
  it('maps a run back to a checkpoint with the same rule', () => {
    const targets = worldClonePlan('paper', '/r/server/world', '/c/id/world').map((c) => c.to)
    expect(targets).toEqual(['/c/id/world', '/c/id/world_nether', '/c/id/world_the_end'])
  })
})

describe('cloneWorld', () => {
  let dir: string
  const copy = async (from: string, to: string) => {
    await fs.cp(from, to, { recursive: true })
    return { method: 'copy' as const }
  }
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'layout-'))
    await fs.mkdir(path.join(dir, 'src', 'world'), { recursive: true })
    await fs.writeFile(path.join(dir, 'src', 'world', 'level.dat'), 'overworld')
    await fs.mkdir(path.join(dir, 'src', 'world_the_end'), { recursive: true })
    await fs.writeFile(path.join(dir, 'src', 'world_the_end', 'level.dat'), 'end')
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('copies only the main folder for vanilla', async () => {
    await cloneWorld('vanilla', path.join(dir, 'src', 'world'), path.join(dir, 'out', 'world'), copy)
    expect(await fs.readdir(path.join(dir, 'out'))).toEqual(['world'])
  })
  it('copies the Paper folders that exist and skips the missing nether', async () => {
    const result = await cloneWorld(
      'paper',
      path.join(dir, 'src', 'world'),
      path.join(dir, 'out', 'world'),
      copy,
    )
    expect(result.method).toBe('copy')
    expect((await fs.readdir(path.join(dir, 'out'))).sort()).toEqual(['world', 'world_the_end'])
    expect(await fs.readFile(path.join(dir, 'out', 'world_the_end', 'level.dat'), 'utf8')).toBe('end')
  })
  it('fails when the main folder is missing', async () => {
    await expect(
      cloneWorld('paper', path.join(dir, 'src', 'nope'), path.join(dir, 'out', 'world'), copy),
    ).rejects.toThrow()
  })
})
