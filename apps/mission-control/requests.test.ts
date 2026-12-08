import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RunRequestSchema } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import { writeRunRequest } from './requests.js'
import { findRunDir, isRunId } from './run-id.js'

const NOW = Date.parse('2026-12-06T10:11:12.345Z')
const clock: Clock = { now: () => NOW, sleep: () => Promise.resolve() }

// Creating a symlink needs Developer Mode or admin on Windows; CI runs Linux and always has it
const canSymlink = (() => {
  try {
    const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-symlink-probe-'))
    fs.writeFileSync(path.join(probe, 'target'), '')
    fs.symlinkSync(path.join(probe, 'target'), path.join(probe, 'link'))
    fs.rmSync(probe, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
})()

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-requests-'))
  fs.mkdirSync(path.join(dir, 'run-1'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('isRunId', () => {
  it('accepts file-safe ids and rejects anything that could leave the runs folder', () => {
    for (const ok of ['run-1', 'iron_tools.2026-12-01', 'A', '2026-12-01T10-00-00Z'])
      expect(isRunId(ok)).toBe(true)
    const bad = [
      '',
      '.',
      '..',
      '.hidden',
      '../etc',
      'a/b',
      'a\\b',
      'a b',
      'a..b',
      'a\0b',
      '%2e%2e',
      'x'.repeat(129),
    ]
    for (const id of bad) expect(isRunId(id)).toBe(false)
  })
})

describe('findRunDir', () => {
  it('finds existing run folders only', async () => {
    expect(await findRunDir(dir, 'run-1')).toBe(path.join(dir, 'run-1'))
    expect(await findRunDir(dir, 'missing')).toBeNull()
    expect(await findRunDir(dir, '../')).toBeNull()
    fs.writeFileSync(path.join(dir, 'file'), 'x')
    expect(await findRunDir(dir, 'file')).toBeNull()
  })

  it.runIf(canSymlink)('does not follow a symlink out of the runs folder', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-outside-'))
    fs.symlinkSync(outside, path.join(dir, 'link'))
    expect(await findRunDir(dir, 'link')).toBeNull()
    fs.rmSync(outside, { recursive: true, force: true })
  })
})

describe('writeRunRequest', () => {
  it('writes a request file the runner can validate, with no temporary file left behind', async () => {
    const outcome = await writeRunRequest({ runsDir: dir, runId: 'run-1', body: { kind: 'stop' }, clock })
    expect(outcome.ok).toBe(true)
    const files = fs.readdirSync(path.join(dir, 'run-1', 'requests'))
    expect(files).toEqual(['2026-12-06T10-11-12-345Z-stop.json'])
    const written: unknown = JSON.parse(
      fs.readFileSync(path.join(dir, 'run-1', 'requests', files[0] ?? ''), 'utf8'),
    )
    expect(RunRequestSchema.parse(written)).toEqual({ kind: 'stop', at: '2026-12-06T10:11:12.345Z' })
  })

  it('supports checkpoint requests', async () => {
    const outcome = await writeRunRequest({
      runsDir: dir,
      runId: 'run-1',
      body: { kind: 'checkpoint' },
      clock,
    })
    expect(outcome).toMatchObject({ ok: true, request: { kind: 'checkpoint' } })
  })

  it('rejects unknown kinds and malformed bodies', async () => {
    for (const body of [{ kind: 'delete' }, {}, null, 'stop', 5, { kind: ['stop'] }]) {
      const outcome = await writeRunRequest({ runsDir: dir, runId: 'run-1', body, clock })
      expect(outcome).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
    }
    expect(fs.existsSync(path.join(dir, 'run-1', 'requests'))).toBe(false)
  })

  it('rejects ids that are invalid or name no run, and writes nothing', async () => {
    for (const runId of ['../outside', 'missing', '..', 'run-1/../run-1']) {
      const outcome = await writeRunRequest({ runsDir: dir, runId, body: { kind: 'stop' }, clock })
      expect(outcome).toMatchObject({ ok: false, code: 'BAD_RUN' })
    }
    expect(fs.readdirSync(dir)).toEqual(['run-1'])
  })
})
