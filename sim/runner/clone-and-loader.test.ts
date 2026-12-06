import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assertInside, cloneCommand, cloneFolder } from './clone-folder.js'
import { findScenarioFiles, fromModule, isScenarioPath, loadScenario } from './scenario-loader.js'
import { SKILL_SCENARIO } from './__fixtures__/fakes.js'
import { defineScenario } from '../../src/contracts/index.js'

const REAL_SCENARIOS = path.resolve(import.meta.dirname, '..', 'scenarios')

describe('cloneCommand', () => {
  it('uses APFS clones on macOS and reflinks on Linux', () => {
    expect(cloneCommand('darwin', '/a', '/b')).toEqual({ command: 'cp', args: ['-c', '-R', '/a', '/b'] })
    expect(cloneCommand('linux', '/a', '/b')).toEqual({
      command: 'cp',
      args: ['-R', '--reflink=auto', '/a', '/b'],
    })
  })
  it('has no clone command elsewhere', () => {
    expect(cloneCommand('win32', '/a', '/b')).toBeNull()
  })
})

describe('assertInside', () => {
  it('accepts paths below the parent and rejects the parent, siblings and escapes', () => {
    expect(() => {
      assertInside('/runs/a', '/runs/a/server')
    }).not.toThrow()
    for (const bad of ['/runs/a', '/runs/b/server', '/runs/a/../b', '/']) {
      expect(() => {
        assertInside('/runs/a', bad)
      }).toThrow()
    }
  })
})

describe('cloneFolder', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'clone-'))
    await fs.mkdir(path.join(dir, 'src', 'region'), { recursive: true })
    await fs.writeFile(path.join(dir, 'src', 'region', 'r.0.0.mca'), 'chunks')
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('clones a folder and leaves the source untouched', async () => {
    const result = await cloneFolder(path.join(dir, 'src'), path.join(dir, 'out', 'world'))
    expect(['clone', 'copy']).toContain(result.method)
    expect(await fs.readFile(path.join(dir, 'out', 'world', 'region', 'r.0.0.mca'), 'utf8')).toBe('chunks')
    await fs.writeFile(path.join(dir, 'out', 'world', 'region', 'r.0.0.mca'), 'changed')
    expect(await fs.readFile(path.join(dir, 'src', 'region', 'r.0.0.mca'), 'utf8')).toBe('chunks')
  })
  it('falls back to a plain copy on platforms without a clone command', async () => {
    const result = await cloneFolder(path.join(dir, 'src'), path.join(dir, 'plain'), 'win32')
    expect(result.method).toBe('copy')
    expect(await fs.readFile(path.join(dir, 'plain', 'region', 'r.0.0.mca'), 'utf8')).toBe('chunks')
  })
})

describe('isScenarioPath', () => {
  it('tells ids from paths', () => {
    expect(isScenarioPath('craft-planks')).toBe(false)
    expect(isScenarioPath('./x/craft-planks')).toBe(true)
    expect(isScenarioPath('craft-planks.ts')).toBe(true)
  })
})

describe('fromModule', () => {
  const valid = defineScenario(SKILL_SCENARIO)
  it('takes the default export and the act function', () => {
    const act = () => Promise.resolve()
    const result = fromModule({ default: valid, act }, 'f.ts')
    expect(result.ok && result.loaded.act).toBe(act)
    expect(result.ok && result.loaded.scenario.id).toBe('fake-skill')
  })
  it('rejects an invalid default export', () => {
    const result = fromModule({ default: { id: 'Bad Id' } }, 'f.ts')
    expect(!result.ok && result.message).toContain('Invalid scenario')
  })
  it('requires act for skill scenarios and a function when given', () => {
    expect(fromModule({ default: valid }, 'f.ts').ok).toBe(false)
    expect(fromModule({ default: valid, act: 'nope' }, 'f.ts').ok).toBe(false)
  })
  it('does not require act for other kinds', () => {
    const team = {
      ...SKILL_SCENARIO,
      id: 'team-one',
      kind: 'milestone' as const,
      team: { commander: 'Commander', workers: 2, personas: 'random' as const },
    }
    const result = fromModule({ default: team }, 'f.ts')
    expect(result.ok && result.loaded.act).toBeNull()
  })
})

describe('loading real scenarios', () => {
  it('finds a scenario by id below the scenarios folder', async () => {
    const files = await findScenarioFiles(REAL_SCENARIOS, 'craft-planks')
    expect(files).toHaveLength(1)
    expect(files[0]).toContain(path.join('skills', 'crafting', 'craft-planks.ts'))
  })
  it('loads the example skill scenario by id and by path', async () => {
    const byId = await loadScenario('craft-planks', REAL_SCENARIOS)
    expect(byId.ok && byId.loaded.scenario.kind).toBe('skill')
    expect(byId.ok && typeof byId.loaded.act).toBe('function')
    const file = path.join(REAL_SCENARIOS, 'skills', 'crafting', 'craft-planks.ts')
    const byPath = await loadScenario(file, REAL_SCENARIOS)
    expect(byPath.ok && byPath.loaded.file).toBe(file)
  })
  it('reports unknown ids and unloadable paths as values', async () => {
    const unknown = await loadScenario('no-such-scenario', REAL_SCENARIOS)
    expect(!unknown.ok && unknown.message).toContain('No scenario')
    const broken = await loadScenario('./does-not-exist.ts', REAL_SCENARIOS)
    expect(!broken.ok && broken.message).toContain('Cannot load scenario')
  })
})
