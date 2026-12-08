import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listWorldEntries, missingPlaces, selectWorlds, type WorldEntry } from './catalogue.js'
import { WorldManifestSchema } from './manifest.js'

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

function entry(id: string, tags: string[], places: string[] = ['camp'], present = true): WorldEntry {
  const manifest = WorldManifestSchema.parse({
    folder: `worlds/${id}`,
    tags,
    places: Object.fromEntries(places.map((p) => [p, { x: 0, z: 0 }])),
  })
  return { id, manifest, present }
}

const ENTRIES = [
  entry('local', []),
  entry('pool-1', ['pool:good']),
  entry('pool-2', ['pool:good']),
  entry('seed-42', ['pool:control']),
]

describe('selectWorlds', () => {
  it('takes ids in the order given, each once', () => {
    expect(selectWorlds('pool-2,pool-1,pool-2', ENTRIES)).toEqual({ ok: true, ids: ['pool-2', 'pool-1'] })
  })

  it('expands a tag to every world that has it', () => {
    expect(selectWorlds('pool:good', ENTRIES)).toEqual({ ok: true, ids: ['pool-1', 'pool-2'] })
    expect(selectWorlds('pool:good,pool:control', ENTRIES)).toEqual({
      ok: true,
      ids: ['pool-1', 'pool-2', 'seed-42'],
    })
  })

  it('mixes ids and tags without repeats', () => {
    expect(selectWorlds('pool-2,pool:good', ENTRIES)).toEqual({ ok: true, ids: ['pool-2', 'pool-1'] })
  })

  it('names the known worlds and tags when something is unknown', () => {
    const result = selectWorlds('pool-9', ENTRIES)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.message).toContain('Unknown world or tag "pool-9"')
      expect(result.message).toContain('pool-1')
      expect(result.message).toContain('pool:control')
    }
  })

  it('rejects an empty item', () => {
    expect(selectWorlds('pool-1,', ENTRIES)).toMatchObject({ ok: false })
  })
})

describe('missingPlaces', () => {
  it('lists the needed places the manifest lacks, once each', () => {
    const manifest = entry('w', [], ['camp', 'forest']).manifest
    expect(missingPlaces(manifest, ['camp', 'end-arrival', 'end-arrival', 'nether-entry'])).toEqual([
      'end-arrival',
      'nether-entry',
    ])
    expect(missingPlaces(manifest, ['camp'])).toEqual([])
  })
})

describe('listWorldEntries', () => {
  it('reads manifests, skips candidates.json and reports whether each folder exists', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mas-catalogue-'))
    dirs.push(root)
    const worldsDir = path.join(root, 'sim', 'worlds')
    await fs.mkdir(worldsDir, { recursive: true })
    await fs.mkdir(path.join(root, 'worlds', 'here'), { recursive: true })
    await fs.writeFile(path.join(worldsDir, 'here.json'), JSON.stringify({ folder: 'worlds/here' }))
    await fs.writeFile(
      path.join(worldsDir, 'gone.json'),
      JSON.stringify({ folder: 'worlds/gone', seed: '7' }),
    )
    await fs.writeFile(path.join(worldsDir, 'broken.json'), '{ nope')
    await fs.writeFile(path.join(worldsDir, 'candidates.json'), JSON.stringify({ candidates: [] }))
    const { entries, problems } = await listWorldEntries(worldsDir, root)
    expect(entries.map((e) => [e.id, e.present])).toEqual([
      ['gone', false],
      ['here', true],
    ])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('not valid JSON')
  })

  it('reports an unreadable folder as a problem', async () => {
    const result = await listWorldEntries('/does/not/exist', '/')
    expect(result.entries).toEqual([])
    expect(result.problems[0]).toContain('Cannot read')
  })
})
