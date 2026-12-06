import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PAPER_CONFIG_FILES, paperConfigFiles, writePaperConfig } from './paper-config.js'
import { linkPaperCache } from './paper-cache.js'

/** Flattens the small YAML subset the profile uses (nested maps, scalars, comments) into `a.b.c -> value`. */
function flatten(text: string): Record<string, string> {
  const result: Record<string, string> = {}
  const stack: string[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    expect(line).not.toMatch(/\t/)
    const indent = line.length - line.trimStart().length
    expect(indent % 2).toBe(0)
    const [key, ...rest] = line.trim().split(':')
    stack.length = indent / 2
    stack.push(key ?? '')
    const value = rest.join(':').trim()
    if (value !== '') result[stack.join('.')] = value
  }
  return result
}

const files = paperConfigFiles({ simulationDistance: 6 })

describe('paperConfigFiles', () => {
  it('writes the four files Paper reads', () => {
    expect(Object.keys(files).sort()).toEqual(
      [
        'bukkit.yml',
        path.join('config', 'paper-global.yml'),
        path.join('config', 'paper-world-defaults.yml'),
        'spigot.yml',
      ].sort(),
    )
  })
  it('keeps every file small and commented', () => {
    for (const text of Object.values(files)) {
      expect(text.split('\n').length).toBeLessThan(60)
      expect(text).toMatch(/^# Written by the simulation runner/)
    }
  })
  it('keeps vanilla explosions, redstone, mob caps and collisions', () => {
    const world = flatten(files[PAPER_CONFIG_FILES.worldDefaults] ?? '')
    expect(world).toMatchObject({
      'environment.optimize-explosions': 'false',
      'environment.disable-explosion-knockback': 'false',
      'misc.redstone-implementation': 'VANILLA',
      'entities.spawning.per-player-mob-spawns': 'false',
      'collisions.max-entity-collisions': '24',
    })
  })
  it('keeps entities active and tracked as far as the simulation distance reaches', () => {
    const spigot = flatten(files[PAPER_CONFIG_FILES.spigot] ?? '')
    expect(spigot['world-settings.default.entity-activation-range.monsters']).toBe('96')
    expect(spigot['world-settings.default.entity-activation-range.tick-inactive-villagers']).toBe('true')
    expect(spigot['world-settings.default.entity-tracking-range.monsters']).toBe('160')
    expect(spigot['world-settings.default.merge-radius.item']).toBe('0.5')
    expect(spigot['settings.restart-on-crash']).toBe('false')
    const wider = flatten(paperConfigFiles({ simulationDistance: 10 })[PAPER_CONFIG_FILES.spigot] ?? '')
    expect(wider['world-settings.default.entity-activation-range.animals']).toBe('160')
  })
  it('does not throttle joins and turns timings off', () => {
    expect(flatten(files[PAPER_CONFIG_FILES.bukkit] ?? '')['settings.connection-throttle']).toBe('-1')
    expect(flatten(files[PAPER_CONFIG_FILES.global] ?? '')['timings.enabled']).toBe('false')
  })
})

describe('writePaperConfig and linkPaperCache', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paper-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('writes the files below the server folder, creating config/', async () => {
    await writePaperConfig(dir, { simulationDistance: 6 })
    const text = await fs.readFile(path.join(dir, 'config', 'paper-world-defaults.yml'), 'utf8')
    expect(text).toContain('redstone-implementation: VANILLA')
    expect(await fs.readFile(path.join(dir, 'bukkit.yml'), 'utf8')).toContain('connection-throttle')
  })
  it('links the Paper cache folders that exist in the template and nothing else', async () => {
    const template = path.join(dir, 'template')
    const run = path.join(dir, 'run')
    await fs.mkdir(path.join(template, 'cache'), { recursive: true })
    await fs.writeFile(path.join(template, 'cache', 'patched.jar'), 'x')
    await fs.mkdir(path.join(template, 'plugins'), { recursive: true })
    await fs.mkdir(run)
    expect(await linkPaperCache(template, run)).toEqual(['cache'])
    expect(await fs.readFile(path.join(run, 'cache', 'patched.jar'), 'utf8')).toBe('x')
    expect((await fs.lstat(path.join(run, 'cache'))).isSymbolicLink()).toBe(true)
    expect(await fs.readdir(run)).toEqual(['cache'])
  })
  it('links nothing when Paper never started in the template folder', async () => {
    await fs.mkdir(path.join(dir, 'run'))
    expect(await linkPaperCache(path.join(dir, 'missing'), path.join(dir, 'run'))).toEqual([])
  })
})
