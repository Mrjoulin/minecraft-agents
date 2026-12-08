import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  checkServerJar,
  defaultServerSpec,
  flavourProblem,
  missingJarMessage,
  resolveCheckedServer,
  resolveServerSpec,
  serverSpecOf,
} from './server-spec.js'
import type { RunPaths } from './types.js'

const PATHS = { serverDir: '/repo/server' }

describe('server spec', () => {
  it('defaults to the vanilla jar in the template server folder', () => {
    expect(defaultServerSpec(PATHS)).toEqual({
      flavour: 'vanilla',
      jarPath: path.join('/repo/server', 'server.jar'),
    })
    expect(serverSpecOf({ paths: PATHS as RunPaths })).toEqual(defaultServerSpec(PATHS))
  })
  it('uses the flavour jar name, or the explicit jar', () => {
    expect(resolveServerSpec(PATHS, 'paper', null)).toEqual({
      flavour: 'paper',
      jarPath: path.join('/repo/server', 'paper.jar'),
    })
    expect(resolveServerSpec(PATHS, 'paper', '/x/p.jar').jarPath).toBe('/x/p.jar')
    expect(resolveServerSpec(PATHS, 'vanilla', null).jarPath).toBe(path.join('/repo/server', 'server.jar'))
  })
  it('names the file and says how to get a missing jar', () => {
    const paper = missingJarMessage({ flavour: 'paper', jarPath: '/repo/server/paper.jar' })
    expect(paper).toContain('/repo/server/paper.jar')
    expect(paper).toContain('scripts/get-paper.sh')
    const vanilla = missingJarMessage({ flavour: 'vanilla', jarPath: '/repo/server/server.jar' })
    expect(vanilla).toContain('/repo/server/server.jar')
    expect(vanilla).toContain('AGENTS.md')
  })
})

describe('checkServerJar', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jar-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('accepts a file and rejects a missing jar or a folder', async () => {
    const jar = path.join(dir, 'paper.jar')
    await fs.writeFile(jar, 'x')
    expect(await checkServerJar({ flavour: 'paper', jarPath: jar })).toBeNull()
    expect(await checkServerJar({ flavour: 'paper', jarPath: path.join(dir, 'nope.jar') })).toContain(
      'nope.jar',
    )
    expect(await checkServerJar({ flavour: 'paper', jarPath: dir })).toContain('does not exist')
  })

  it('resolves and checks in one step', async () => {
    await fs.writeFile(path.join(dir, 'server.jar'), 'x')
    expect(await resolveCheckedServer({ serverDir: dir }, 'vanilla', null)).toEqual({
      ok: true,
      server: { flavour: 'vanilla', jarPath: path.join(dir, 'server.jar') },
    })
    const paper = await resolveCheckedServer({ serverDir: dir }, 'paper', null)
    expect(!paper.ok && paper.message).toContain('paper.jar')
  })
})

describe('flavourProblem', () => {
  it('keeps End fight scenarios off Paper and lets everything else through', () => {
    expect(flavourProblem('paper', ['suite:smoke', 'phase:m8'])).toMatch(/vanilla only/)
    expect(flavourProblem('vanilla', ['phase:m8'])).toBeNull()
    expect(flavourProblem('paper', ['phase:m5'])).toBeNull()
  })
})
