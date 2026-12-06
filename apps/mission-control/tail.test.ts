import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_CHUNK_BYTES, completeLines, parseEventLine, readAppended } from './tail.js'

describe('completeLines', () => {
  it('returns whole lines and leaves a partial last line unread', () => {
    const chunk = Buffer.from('{"a":1}\n{"b":2}\n{"c":')
    const { lines, consumed } = completeLines(chunk)
    expect(lines).toEqual(['{"a":1}', '{"b":2}'])
    expect(consumed).toBe(Buffer.byteLength('{"a":1}\n{"b":2}\n'))
  })

  it('consumes nothing when no line is complete, and skips an endless line', () => {
    expect(completeLines(Buffer.from('{"a":'))).toEqual({ lines: [], consumed: 0 })
    const huge = Buffer.alloc(MAX_CHUNK_BYTES, 'x')
    expect(completeLines(huge)).toEqual({ lines: [], consumed: MAX_CHUNK_BYTES })
  })

  it('skips blank lines and counts bytes, not characters', () => {
    const chunk = Buffer.from('{"t":"é"}\n\n\n')
    const { lines, consumed } = completeLines(chunk)
    expect(lines).toEqual(['{"t":"é"}'])
    expect(consumed).toBe(chunk.length)
  })
})

describe('parseEventLine', () => {
  it('accepts events and rejects everything else without throwing', () => {
    expect(parseEventLine('{"t":5,"kind":"speech","text":"hi"}')).toEqual({
      t: 5,
      kind: 'speech',
      text: 'hi',
    })
    expect(parseEventLine('{"t":"5","kind":"x"}')).toBeNull()
    expect(parseEventLine('{"t":5')).toBeNull()
    expect(parseEventLine('[1,2]')).toBeNull()
  })
})

describe('readAppended', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-tail-'))
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('returns null for a missing file', async () => {
    expect(await readAppended(path.join(dir, 'none.jsonl'), 0)).toBeNull()
  })

  it('reads only what was appended since the offset, finishing a partial line later', async () => {
    const file = path.join(dir, 'events.jsonl')
    fs.writeFileSync(file, '{"t":1,"kind":"a"}\n{"t":2,"ki')
    const first = await readAppended(file, 0)
    expect(first?.lines).toEqual(['{"t":1,"kind":"a"}'])
    const offset = first?.consumed ?? 0
    fs.appendFileSync(file, 'nd":"b"}\n{"t":3,"kind":"c"}\n')
    const second = await readAppended(file, offset)
    expect(second?.lines).toEqual(['{"t":2,"kind":"b"}', '{"t":3,"kind":"c"}'])
    const third = await readAppended(file, offset + (second?.consumed ?? 0))
    expect(third).toMatchObject({ lines: [], consumed: 0, truncated: false })
  })

  it('starts over when the file got shorter', async () => {
    const file = path.join(dir, 'events.jsonl')
    fs.writeFileSync(file, '{"t":1,"kind":"a"}\n')
    fs.writeFileSync(file, '{"t":9}\n')
    const read = await readAppended(file, 500)
    expect(read).toMatchObject({ truncated: true, lines: ['{"t":9}'] })
  })
})
