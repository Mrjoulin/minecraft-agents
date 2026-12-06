// Incremental reading of an append-only JSONL file: a byte offset, whole lines only. A line the writer
// has not finished yet stays unread until its newline arrives.
import fs from 'node:fs/promises'
import { RunEventSchema, type RunEvent } from '../../src/contracts/index.js'

/** Most bytes read per poll, so one huge log cannot stall the collector. */
export const MAX_CHUNK_BYTES = 4 * 1024 * 1024
const NEWLINE = 0x0a

export interface Chunk {
  /** Complete, non-empty lines in the chunk. */
  readonly lines: readonly string[]
  /** Bytes consumed: the offset moves by this much. */
  readonly consumed: number
}

/** Splits a chunk into its complete lines; the bytes after the last newline are left for the next read. */
export function completeLines(chunk: Buffer): Chunk {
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
    // Not JSON (a half-written or damaged line): the caller counts it as a bad line.
    return null
  }
}

export interface TailRead extends Chunk {
  /** The file is shorter than the offset: it was replaced, so reading starts again from the top. */
  readonly truncated: boolean
  readonly size: number
  readonly mtimeMs: number
}

/** Reads whatever complete lines were appended after `offset`. Throws on I/O errors other than a missing file. */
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
    const length = Math.min(stat.size - from, MAX_CHUNK_BYTES)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, from)
    const chunk = completeLines(buffer.subarray(0, bytesRead))
    return { ...chunk, truncated, size: stat.size, mtimeMs: stat.mtimeMs }
  } finally {
    await handle.close()
  }
}

/** True for the error a missing file or folder produces. */
export function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}
