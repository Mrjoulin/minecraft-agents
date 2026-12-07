import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findKit, kitCommands, KITS } from '../kits.js'
import {
  templateFolder,
  forceloadCommand,
  loadWorldManifest,
  resolvePlace,
  teleportCommand,
} from './world-manifest.js'
import { WorldManifestSchema } from '../worlds/index.js'

const REAL_WORLDS = path.resolve(import.meta.dirname, '..', 'worlds')

describe('teleportCommand', () => {
  it('uses the given height', () => {
    expect(teleportCommand('Bob', { x: -443, y: 71, z: -441, dimension: 'overworld' })).toBe(
      'execute in minecraft:overworld run tp Bob -442.5 71 -440.5',
    )
  })
  it('finds the surface when no height is given, in the right dimension', () => {
    expect(teleportCommand('Bob', { x: 40, z: 0, dimension: 'the_end' })).toBe(
      'execute in minecraft:the_end positioned 40.5 0 0.5 positioned over motion_blocking_no_leaves run tp Bob ~ ~ ~',
    )
  })
})

describe('forceloadCommand', () => {
  it('loads and releases the place chunk in its dimension', () => {
    const place = { x: -620, z: -620, dimension: 'overworld' as const }
    expect(forceloadCommand(place, 'add')).toBe('execute in minecraft:overworld run forceload add -620 -620')
    expect(forceloadCommand(place, 'remove')).toBe(
      'execute in minecraft:overworld run forceload remove -620 -620',
    )
  })
})

describe('resolvePlace', () => {
  const manifest = WorldManifestSchema.parse({ folder: 'w', places: { camp: { x: 1, z: 2 } } })
  it('finds a place and defaults to the overworld', () => {
    expect(resolvePlace(manifest, 'camp')).toEqual({
      ok: true,
      place: { x: 1, z: 2, dimension: 'overworld' },
    })
  })
  it('names the known places when one is missing', () => {
    const result = resolvePlace(manifest, 'nowhere')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toContain('camp')
  })
})

describe('templateFolder', () => {
  const manifest = WorldManifestSchema.parse({ folder: 'world-backup' })
  it('uses the Paper template only for Paper, when there is one', () => {
    const withPaper = { ...manifest, paperFolder: 'world-backup-paper' }
    expect(templateFolder(withPaper, 'paper')).toBe('world-backup-paper')
    expect(templateFolder(withPaper, 'vanilla')).toBe('world-backup')
    expect(templateFolder(manifest, 'paper')).toBe('world-backup')
  })
})

describe('loadWorldManifest', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'worlds-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('reads a valid manifest', async () => {
    await fs.writeFile(path.join(dir, 'w.json'), JSON.stringify({ folder: 'world-backup' }))
    const result = await loadWorldManifest(dir, 'w')
    expect(result).toMatchObject({ ok: true, manifest: { folder: 'world-backup', places: {} } })
  })
  it('reports a missing, broken or invalid manifest', async () => {
    await fs.writeFile(path.join(dir, 'broken.json'), '{nope')
    await fs.writeFile(path.join(dir, 'invalid.json'), JSON.stringify({ places: {} }))
    for (const name of ['missing', 'broken', 'invalid']) {
      expect((await loadWorldManifest(dir, name)).ok).toBe(false)
    }
  })
  it('accepts the local test world with the places the runner promises', async () => {
    const result = await loadWorldManifest(REAL_WORLDS, 'local')
    expect(result.ok && result.manifest.folder).toBe('world-backup')
    expect(result.ok && Object.keys(result.manifest.places)).toEqual(
      expect.arrayContaining(['camp', 'end-arrival', 'test-area']),
    )
  })
})

describe('kits', () => {
  it('finds a kit and reports unknown ones with the known names', () => {
    expect(findKit('oak-logs')).toEqual({ ok: true, items: KITS['oak-logs'] })
    const missing = findKit('nope')
    expect(!missing.ok && missing.message).toContain('iron-age')
  })
  it('clears the inventory first, then gives each item', () => {
    expect(kitCommands('Bob', [['oak_log', 4]])).toEqual(['clear Bob', 'give Bob minecraft:oak_log 4'])
    expect(kitCommands('Bob', [])).toEqual(['clear Bob'])
  })
  it('only gives items in sane amounts', () => {
    for (const items of Object.values(KITS)) {
      for (const [item, count] of items) {
        expect(item).toMatch(/^[a-z_]+$/)
        expect(count).toBeGreaterThan(0)
        expect(count).toBeLessThanOrEqual(6400)
      }
    }
  })
})
