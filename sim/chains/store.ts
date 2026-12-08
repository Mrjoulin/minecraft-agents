// Stored chain results (E3): one append-only JSON file per night under `logs/chains/<chain>/`.
import fs from 'node:fs'
import path from 'node:path'
import { errorMessage } from '../../src/runtime/index.js'
import { ChainResultSchema, type ChainResult } from './chain.js'

export function chainDir(chainId: string): string {
  return path.join('logs', 'chains', chainId)
}

export function writeResult(dir: string, result: ChainResult, now: Date): void {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `chain-${now.toISOString().replace(/[:.]/g, '-')}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2))
}

/** Reads every stored chain result, oldest first. A corrupt file (killed process mid-write) is
 * reported through `warn` and skipped instead of crashing every later night; results are append-only. */
export function loadResults(dir: string, warn: (line: string) => void): readonly ChainResult[] {
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('chain-') && f.endsWith('.json'))
    .sort()
  const results: ChainResult[] = []
  for (const f of files) {
    try {
      results.push(ChainResultSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))))
    } catch (err) {
      warn(`[chain] skipping unreadable result ${f}: ${errorMessage(err)}`)
    }
  }
  return results
}
