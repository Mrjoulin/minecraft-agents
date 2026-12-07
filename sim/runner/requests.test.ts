import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { consumeRequests, parseRequest } from './requests.js'

const AT = '2026-12-06T18:00:00.000Z'

describe('parseRequest', () => {
  it('accepts stop and checkpoint requests', () => {
    expect(parseRequest(JSON.stringify({ kind: 'stop', at: AT }))).toEqual({
      ok: true,
      request: { kind: 'stop', at: AT },
    })
    expect(parseRequest(JSON.stringify({ kind: 'checkpoint', at: AT })).ok).toBe(true)
  })
  it('rejects bad JSON and unknown kinds', () => {
    expect(parseRequest('{nope').ok).toBe(false)
    expect(parseRequest(JSON.stringify({ kind: 'explode', at: AT })).ok).toBe(false)
    expect(parseRequest(JSON.stringify({ kind: 'stop' })).ok).toBe(false)
  })
})

describe('consumeRequests', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'requests-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('returns nothing for a missing folder', async () => {
    expect(await consumeRequests(path.join(dir, 'absent'))).toEqual({ requests: [], problems: [] })
  })
  it('reads valid files in name order, reports bad ones and deletes them all', async () => {
    await fs.writeFile(path.join(dir, '2-stop.json'), JSON.stringify({ kind: 'stop', at: AT }))
    await fs.writeFile(path.join(dir, '1-checkpoint.json'), JSON.stringify({ kind: 'checkpoint', at: AT }))
    await fs.writeFile(path.join(dir, '3-bad.json'), 'not json')
    await fs.writeFile(path.join(dir, 'notes.txt'), 'ignored')
    const batch = await consumeRequests(dir)
    expect(batch.requests.map((r) => r.kind)).toEqual(['checkpoint', 'stop'])
    expect(batch.problems).toHaveLength(1)
    expect(batch.problems[0]).toContain('3-bad.json')
    expect(await fs.readdir(dir)).toEqual(['notes.txt'])
    expect((await consumeRequests(dir)).requests).toEqual([])
  })
})
