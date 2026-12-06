// Stop and checkpoint requests: Mission Control only drops a small file into `runs/<id>/requests/`;
// the runner (P5) picks it up and acts on it.
import fs from 'node:fs/promises'
import path from 'node:path'
import { RUN_FILES, RunRequestSchema, type RunRequest } from '../../src/contracts/index.js'
import { errorMessage, withTimeout, type Clock } from '../../src/runtime/index.js'
import { findRunDir } from './run-id.js'

const WRITE_TIMEOUT_MS = 5000

export type RequestOutcome =
  | { readonly ok: true; readonly file: string; readonly request: RunRequest }
  | {
      readonly ok: false
      readonly code: 'BAD_RUN' | 'BAD_REQUEST' | 'WRITE_FAILED'
      readonly message: string
    }

export interface WriteRequestOptions {
  readonly runsDir: string
  readonly runId: string
  /** The body the client sent; only `kind` is read. */
  readonly body: unknown
  readonly clock: Clock
}

/** File-name-safe timestamp (no colons), sortable so the runner sees requests in order. */
function stamp(at: string): string {
  return at.replace(/[:.]/g, '-')
}

/** Validates and writes one request. The file appears whole or not at all (written aside, then renamed). */
export async function writeRunRequest({
  runsDir,
  runId,
  body,
  clock,
}: WriteRequestOptions): Promise<RequestOutcome> {
  const parsed = RunRequestSchema.safeParse({
    kind: typeof body === 'object' && body !== null && 'kind' in body ? body.kind : undefined,
    at: new Date(clock.now()).toISOString(),
  })
  if (!parsed.success) {
    return { ok: false, code: 'BAD_REQUEST', message: 'kind must be "stop" or "checkpoint"' }
  }
  try {
    const runDir = await withTimeout(findRunDir(runsDir, runId), WRITE_TIMEOUT_MS, 'find run')
    if (runDir === null) return { ok: false, code: 'BAD_RUN', message: `no such run: ${runId}` }
    const dir = path.join(runDir, RUN_FILES.requests)
    const file = path.join(dir, `${stamp(parsed.data.at)}-${parsed.data.kind}.json`)
    await withTimeout(writeWhole(dir, file, parsed.data), WRITE_TIMEOUT_MS, 'write request')
    return { ok: true, file, request: parsed.data }
  } catch (err) {
    return { ok: false, code: 'WRITE_FAILED', message: errorMessage(err) }
  }
}

async function writeWhole(dir: string, file: string, request: RunRequest): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  const aside = `${file}.tmp`
  await fs.writeFile(aside, `${JSON.stringify(request)}\n`, { flag: 'wx' })
  await fs.rename(aside, file)
}
