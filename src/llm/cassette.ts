// Recorded LLM replies (JSONL), so runs can be replayed without network, cost or randomness.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { CompletionRequest } from './transport.js'

const EntrySchema = z.object({ key: z.string().length(64), content: z.string() })

export interface Cassette {
  get(key: string): string | undefined
  put(key: string, content: string): void
  readonly size: number
}

/** Stable key for a request: the same prompt to the same model at the same temperature replays. */
export function cassetteKey(r: CompletionRequest): string {
  const material = JSON.stringify([r.agent, r.model, r.temperature, r.system, r.user])
  return crypto.createHash('sha256').update(material).digest('hex')
}

function load(file: string): Map<string, string> {
  if (!fs.existsSync(file)) return new Map()
  const entries = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const parsed = EntrySchema.safeParse(JSON.parse(line))
      if (!parsed.success) throw new Error(`Invalid cassette entry on line ${i + 1} of ${file}`)
      return [parsed.data.key, parsed.data.content] as const
    })
  return new Map(entries)
}

/** Opens (or creates on first write) the cassette file; later entries for a key win. */
export function openCassette(file: string): Cassette {
  let entries = load(file)
  return {
    get: (key) => entries.get(key),
    put(key, content) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.appendFileSync(file, JSON.stringify({ key, content }) + '\n')
      entries = new Map(entries).set(key, content)
    },
    get size() {
      return entries.size
    },
  }
}
