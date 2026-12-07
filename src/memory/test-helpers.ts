// Shared by the memory tests: a clock that moves only when told to, and throw-away folders.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Clock } from '../runtime/index.js'

export interface ManualClock extends Clock {
  advance: (ms: number) => void
}

export function manualClock(start = 1_000_000): ManualClock {
  let t = start
  return {
    now: () => t,
    sleep: () => Promise.resolve(),
    advance: (ms) => {
      t += ms
    },
  }
}

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'memory-test-'))
}
