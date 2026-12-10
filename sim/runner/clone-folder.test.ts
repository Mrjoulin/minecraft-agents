import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertInside, cloneCommand, cloneFolder } from './clone-folder.js'

async function write(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}

describe('cloneFolder', () => {
  it('copies the world without the server-held session.lock on the plain-copy path', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'clone-'))
    await write(path.join(dir, 'world', 'session.lock'), 'held by the live server')
    await write(path.join(dir, 'world', 'region', 'r.0.0.mca'), 'chunks')
    const to = path.join(dir, 'copy')
    const result = await cloneFolder(path.join(dir, 'world'), to, 'win32')
    expect(result).toEqual({ method: 'copy' })
    await expect(fs.access(path.join(to, 'session.lock'))).rejects.toThrow()
    await expect(fs.readFile(path.join(to, 'region', 'r.0.0.mca'), 'utf8')).resolves.toBe('chunks')
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('keeps every file when the source has no lock file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'clone-'))
    await write(path.join(dir, 'world', 'level.dat'), 'overworld')
    const to = path.join(dir, 'copy')
    await cloneFolder(path.join(dir, 'world'), to, 'win32')
    await expect(fs.readFile(path.join(to, 'level.dat'), 'utf8')).resolves.toBe('overworld')
    await fs.rm(dir, { recursive: true, force: true })
  })
})

describe('cloneCommand', () => {
  it('has a per-platform command only where one is safe, null elsewhere', () => {
    expect(cloneCommand('darwin', 'a', 'b')?.command).toBe('cp')
    expect(cloneCommand('linux', 'a', 'b')?.command).toBe('cp')
    expect(cloneCommand('win32', 'a', 'b')).toBeNull()
  })
})

describe('assertInside', () => {
  it('accepts a child strictly inside and rejects siblings, parents and the parent itself', () => {
    expect(() => {
      assertInside('/runs', '/runs/a/world')
    }).not.toThrow()
    expect(() => {
      assertInside('/runs', '/runs/../elsewhere')
    }).toThrow()
    expect(() => {
      assertInside('/runs', '/runs')
    }).toThrow()
  })
})
