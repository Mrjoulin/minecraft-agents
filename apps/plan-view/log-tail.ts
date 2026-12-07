// Incremental reading of one run's append-only events.jsonl: a byte offset, whole lines only. A line the writer
// has not finished stays unread until its newline arrives. (Mission Control has the same reader; apps may only
// import each other through index.ts and Mission Control imports this module, so a copy is kept here.)
import fs from 'node:fs/promises'
import { RunEventSchema, type RunEvent } from '../../src/contracts/index.js'

/** Most bytes read per call, so one huge log is read in steps. */
const MAX_CHUNK_BYTES = 4 * 1024 * 1024
const NEWLINE = 0x0a

export interface TailRead {
  /** Complete, non-empty lines after the offset. */
  readonly lines: readonly string[]
  /** Bytes consumed: the offset moves by this much. */
  readonly consumed: number
  /** The file is shorter than the offset: it was replaced, so reading restarted from the top. */
  readonly truncated: boolean
  readonly size: number
}

/** True for the error a missing file or folder produces. */
export function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

/** The complete lines of a chunk and how many bytes they took; a partial last line is left for next time. */
function completeLines(chunk: Buffer): Pick<TailRead, 'lines' | 'consumed'> {
  const end = chunk.lastIndexOf(NEWLINE)
  if (end < 0) {
    // No newline in a full chunk means a line longer than we will ever read: skip it rather than stall.
    return { lines: [], consumed: chunk.length >= MAX_CHUNK_BYTES ? chunk.length : 0 }
  }
  const lines = chunk
    .subarray(0, end)
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
  return { lines, consumed: end + 1 }
}

/** One log line as an event, or null when it is not valid JSON or not an event. */
export function parseEventLine(line: string): RunEvent | null {
  try {
    const parsed = RunEventSchema.safeParse(JSON.parse(line))
    return parsed.success ? parsed.data : null
  } catch {
    // A half-written or damaged line: the caller counts it as a bad line.
    return null
  }
}

/** Reads what was appended after `offset`. Null when the file does not exist; throws on other I/O errors. */
export async function readAppended(file: string, offset: number): Promise<TailRead | null> {
  let handle: fs.FileHandle
  try {
    handle = await fs.open(file, 'r')
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
  try {
    const stat = await handle.stat()
    const truncated = stat.size < offset
    const from = truncated ? 0 : offset
    const buffer = Buffer.alloc(Math.min(stat.size - from, MAX_CHUNK_BYTES))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, from)
    return { ...completeLines(buffer.subarray(0, bytesRead)), truncated, size: stat.size }
  } finally {
    await handle.close()
  }
}
