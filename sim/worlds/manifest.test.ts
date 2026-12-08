import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WorldManifestSchema,
  isValidSeed,
  loadWorldManifest,
  resolveWorldFolder,
  saveWorldManifest,
} from './manifest.js'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mas-worlds-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe('WorldManifestSchema', () => {
  it('accepts the scenario-runner fields and defaults the rest', () => {
    const manifest = WorldManifestSchema.parse({
      folder: 'worlds/seed-42',
      places: { stronghold: { x: 1712, z: 768 } },
    })
    expect(manifest.places.stronghold).toEqual({ x: 1712, z: 768, dimension: 'overworld' })
    expect(manifest.seed).toBeUndefined()
    expect(manifest.pregen).toEqual([])
    expect(manifest.mcVersion).toBe('1.21.4')
  })

  it('keeps the seed, a place height and pregen areas', () => {
    const manifest = WorldManifestSchema.parse({
      folder: 'worlds/seed-42',
      seed: 42,
      places: { fortress: { x: -80, y: 64, z: 192, dimension: 'the_nether' } },
      pregen: [{ x: 0, z: 0, radiusChunks: 8 }],
    })
    expect(manifest.seed).toBe('42')
    expect(manifest.places.fortress).toEqual({
      x: -80,
      y: 64,
      z: 192,
      dimension: 'the_nether',
    })
    expect(manifest.pregen).toEqual([{ x: 0, z: 0, radiusChunks: 8, dimension: 'overworld' }])
  })

  it('rejects a folder outside the repository', () => {
    expect(() => WorldManifestSchema.parse({ folder: '../outside' })).toThrow(/inside the repository/)
    expect(() => WorldManifestSchema.parse({ folder: 'worlds/../../outside' })).toThrow(
      /inside the repository/,
    )
    expect(() => WorldManifestSchema.parse({ folder: '/absolute/path' })).toThrow(
      /relative to the repository/,
    )
  })

  it('parses the scenario runner hand-made local manifest', () => {
    const manifest = WorldManifestSchema.parse({
      folder: 'world-backup',
      places: {
        camp: { x: -443, y: 71, z: -441 },
        'test-area': { x: -620, z: -620 },
        'end-arrival': { x: 40, z: 0, dimension: 'the_end' },
      },
    })
    expect(manifest.folder).toBe('world-backup')
    expect(manifest.places.camp).toEqual({ x: -443, y: 71, z: -441, dimension: 'overworld' })
    expect(manifest.places['end-arrival']?.dimension).toBe('the_end')
  })

  it('rejects an invalid pregen radius', () => {
    expect(() =>
      WorldManifestSchema.parse({ folder: 'worlds/x', pregen: [{ x: 0, z: 0, radiusChunks: 0 }] }),
    ).toThrow()
    expect(() =>
      WorldManifestSchema.parse({ folder: 'worlds/x', pregen: [{ x: 0, z: 0, radiusChunks: 65 }] }),
    ).toThrow()
  })
})

describe('seeds', () => {
  it('keeps a 64-bit seed as text and turns an old integer seed into text', () => {
    const big = WorldManifestSchema.parse({ folder: 'worlds/x', seed: '8363883376303312479' })
    expect(big.seed).toBe('8363883376303312479')
    expect(WorldManifestSchema.parse({ folder: 'worlds/x', seed: -42 }).seed).toBe('-42')
  })

  it('accepts exactly the signed 64-bit range', () => {
    expect(isValidSeed('9223372036854775807')).toBe(true)
    expect(isValidSeed('-9223372036854775808')).toBe(true)
    expect(isValidSeed('9223372036854775808')).toBe(false)
    expect(isValidSeed('1.5')).toBe(false)
    expect(isValidSeed('')).toBe(false)
    expect(() => WorldManifestSchema.parse({ folder: 'worlds/x', seed: '99999999999999999999' })).toThrow()
  })

  it('has no tags or stats unless given', () => {
    const manifest = WorldManifestSchema.parse({
      folder: 'worlds/x',
      tags: ['pool:good'],
      stats: { village: 80 },
    })
    expect(manifest.tags).toEqual(['pool:good'])
    expect(manifest.stats).toEqual({ village: 80 })
    expect(WorldManifestSchema.parse({ folder: 'worlds/x' }).tags).toEqual([])
    expect(() => WorldManifestSchema.parse({ folder: 'worlds/x', tags: ['Bad Tag'] })).toThrow()
  })
})

describe('loadWorldManifest', () => {
  it('saves and loads a manifest by world id', async () => {
    const dir = await tempDir()
    const manifest = WorldManifestSchema.parse({
      folder: 'worlds/seed-42',
      seed: 42,
      places: { village: { x: 656, z: -304 } },
    })
    const file = await saveWorldManifest(dir, 'seed-42', manifest)
    expect(file).toBe(path.join(dir, 'seed-42.json'))

    await expect(loadWorldManifest(dir, 'seed-42')).resolves.toEqual({ ok: true, manifest })
  })

  it('reports a missing file and invalid JSON as values', async () => {
    const dir = await tempDir()
    await expect(loadWorldManifest(dir, 'missing')).resolves.toMatchObject({ ok: false })
    await fs.writeFile(path.join(dir, 'broken.json'), '{ nope')
    const result = await loadWorldManifest(dir, 'broken')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain('not valid JSON')
  })

  it('rejects an id that is not kebab-case', async () => {
    const result = await loadWorldManifest('does-not-matter', '../escape')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain('Invalid world id')
  })
})

describe('resolveWorldFolder', () => {
  it('resolves a repository-relative folder', () => {
    const root = path.resolve(path.sep, 'repo')
    expect(resolveWorldFolder(root, 'worlds/seed-42')).toBe(path.join(root, 'worlds', 'seed-42'))
  })

  it('refuses a folder that escapes the repository', () => {
    expect(() => resolveWorldFolder(path.join('/', 'repo'), '../outside')).toThrow(/escapes/)
  })
})
