// Prints a readable timeline of a run log. Usage: npm run summarize -- [logs/run-*.jsonl]
import { loadConfig, readProcessEnv } from '../config/index.js'
import type { RunEvent } from '../contracts/index.js'
import { latestRunLog, readEvents } from '../telemetry/index.js'

const SKIP = new Set(['llm', 'action', 'body'])

const str = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).join(', ') : '')
const asRecords = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : []

function beliefLine(e: RunEvent): string {
  const beliefs = typeof e.beliefs === 'object' && e.beliefs !== null ? Object.entries(e.beliefs) : []
  const summary = Object.fromEntries(
    beliefs.map(([k, v]) => {
      const b = v as { guess?: unknown; confidence?: unknown }
      return [k, `${str(b.guess)} (${str(b.confidence)})`]
    }),
  )
  return `BELIEF${e.final ? ' (FINAL)' : ''} ${JSON.stringify(summary)}`
}

function describe(e: RunEvent): string[] {
  switch (e.kind) {
    case 'speech':
      return [
        `SAY  ${str(e.agent)}${e.to ? ' → ' + str(e.to) : ''}: ${str(e.text)}   [heard: ${list(e.heardBy) || '-'}]`,
      ]
    case 'belief':
      return [beliefLine(e)]
    case 'reveal':
      return asRecords(e.rows).map((r) => {
        const score = (r.score ?? {}) as { trait?: unknown; motive?: unknown }
        return `TRUTH ${str(r.name)}: ${str(r.trait)} / ${str(r.motive)} | guess: ${str(r.guess)} | trait ${str(score.trait)} motive ${str(score.motive)}`
      })
    case 'incentive':
      return [
        `INCENTIVE ${str(e.agent)} ${str(e.incentive)} ${str(e.target)} ${str(e.amount)} ${str(e.item)}`,
      ]
    case 'status':
      return [
        `STATS ${str(e.agent)} collected=${str(e.collected)} delivered=${str(e.delivered)} kept=${str(e.kept)} placed=${str(e.placed ?? 0)}`,
      ]
    default:
      return [
        `${e.kind.toUpperCase().padEnd(5)} ${str(e.agent ?? '')} ${str(e.text ?? e.message ?? e.note ?? '')}`,
      ]
  }
}

const file = process.argv[2] ?? latestRunLog(loadConfig(readProcessEnv()).logDir)
if (!file) {
  console.error('No log file found')
  process.exit(1)
}
const events = readEvents(file)
for (const e of events) {
  if (SKIP.has(e.kind) || (e.kind === 'status' && !e.final)) continue
  const t = String(Math.floor(e.t / 1000)).padStart(4)
  describe(e).forEach((line) => {
    console.log(`${t} ${line}`)
  })
}
const count = (kind: string) => events.filter((e) => e.kind === kind).length
console.log(`\n${count('llm')} LLM calls, ${count('error')} errors — ${file}`)
