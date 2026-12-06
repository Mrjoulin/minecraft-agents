// Run ids come from URLs and become folder names, so they are checked before any file is touched.
import fs from 'node:fs/promises'
import path from 'node:path'
import { isMissing } from './log-tail.js'

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const MAX_RUN_ID_LENGTH = 128

/** True for a file-safe run id: no separators, no leading dot, not too long. */
export function isRunId(value: string): boolean {
  return value.length <= MAX_RUN_ID_LENGTH && RUN_ID_PATTERN.test(value) && !value.includes('..')
}

/** The folder of an existing run, or null when the id is invalid or no such folder exists. */
export async function findRunDir(runsDir: string, runId: string): Promise<string | null> {
  if (!isRunId(runId)) return null
  const dir = path.join(runsDir, runId)
  try {
    const stat = await fs.lstat(dir)
    return stat.isDirectory() ? dir : null
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
}
