// Requests from Mission Control: small JSON files dropped into `runs/<id>/requests/`. The runner reads each
// file once and deletes it, so a request is never handled twice.
import fs from 'node:fs/promises'
import path from 'node:path'
import { RunRequestSchema, type RunRequest } from '../../src/contracts/index.js'
import { errorMessage } from '../../src/runtime/index.js'

export interface RequestBatch {
  readonly requests: readonly RunRequest[]
  /** One line per file that could not be read or did not match the schema. */
  readonly problems: readonly string[]
}

const EMPTY: RequestBatch = Object.freeze({ requests: [], problems: [] })

/** Parses the text of one request file. */
export function parseRequest(
  text: string,
): { ok: true; request: RunRequest } | { ok: false; message: string } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (err) {
    return { ok: false, message: `not valid JSON: ${errorMessage(err)}` }
  }
  const parsed = RunRequestSchema.safeParse(json)
  return parsed.success
    ? { ok: true, request: parsed.data }
    : { ok: false, message: parsed.error.issues.map((i) => i.message).join('; ') }
}

async function listRequestFiles(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error(`Cannot read ${dir}: ${errorMessage(err)}`, { cause: err })
  }
}

/** Reads, validates and deletes every request file in `dir`, oldest name first. */
export async function consumeRequests(dir: string): Promise<RequestBatch> {
  const files = await listRequestFiles(dir)
  if (files.length === 0) return EMPTY
  const requests: RunRequest[] = []
  const problems: string[] = []
  for (const file of files) {
    const full = path.join(dir, file)
    const parsed = parseRequest(await fs.readFile(full, 'utf8'))
    if (parsed.ok) requests.push(parsed.request)
    else problems.push(`${file}: ${parsed.message}`)
    await fs.rm(full, { force: true })
  }
  return { requests, problems }
}
