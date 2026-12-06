import fs from 'node:fs'
import path from 'node:path'
import { RunEventSchema, type RunEvent } from '../contracts/index.js'

/** Parses a JSONL run log; throws with the line number when a line is not a valid event. */
export function parseEvents(text: string): readonly RunEvent[] {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const parsed = RunEventSchema.safeParse(JSON.parse(line))
      if (!parsed.success) throw new Error(`Invalid event on line ${i + 1}: ${parsed.error.message}`)
      return parsed.data
    })
}

export function readEvents(file: string): readonly RunEvent[] {
  return parseEvents(fs.readFileSync(file, 'utf8'))
}

/** The most recently modified run log in `logDir`, or null when there is none. */
export function latestRunLog(logDir: string): string | null {
  if (!fs.existsSync(logDir)) return null
  const logs = fs
    .readdirSync(logDir)
    .filter((f) => f.startsWith('run-') && f.endsWith('.jsonl'))
    .map((f) => path.join(logDir, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  return logs[0] ?? null
}
