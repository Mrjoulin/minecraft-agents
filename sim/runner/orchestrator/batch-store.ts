// Keeps the batch record in memory and writes it to `batch.json` after every change. Writes are queued
// one after another and land through a temporary file, so a reader never sees half a file.
import path from 'node:path'
import { errorMessage } from '../../../src/runtime/index.js'
import {
  BATCH_FILE,
  BatchFileSchema,
  type BatchFile,
  type BatchStatus,
  type JobRecord,
} from './batch-file.js'

/** The file operations the store needs; `node:fs/promises` satisfies it. */
export interface BatchFs {
  readonly writeFile: (file: string, text: string) => Promise<void>
  readonly rename: (from: string, to: string) => Promise<void>
}

export interface BatchStore {
  readonly snapshot: () => BatchFile
  readonly updateJob: (jobId: string, change: (job: JobRecord) => JobRecord) => JobRecord
  readonly finish: (status: BatchStatus, endedAt: string) => void
  /** Waits for queued writes; resolves with the problems any of them had (empty when all landed). */
  readonly flush: () => Promise<readonly string[]>
}

function maxOrNull(values: readonly (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null)
  return known.length > 0 ? Math.max(...known) : null
}

/** Batch-level peak: the highest peak of any job. */
function withPeak(batch: BatchFile): BatchFile {
  return { ...batch, peakRssMb: maxOrNull(batch.jobs.map((j) => j.peakRssMb)) }
}

/** Validates `initial`, writes it at once and again after each change. */
export function createBatchStore(dir: string, initial: BatchFile, fs: BatchFs): BatchStore {
  let current = BatchFileSchema.parse(initial)
  let queue: Promise<void> = Promise.resolve()
  const problems: string[] = []
  const file = path.join(dir, BATCH_FILE)

  const write = async (text: string): Promise<void> => {
    try {
      await fs.writeFile(`${file}.tmp`, text)
      await fs.rename(`${file}.tmp`, file)
    } catch (err) {
      problems.push(`cannot write ${file}: ${errorMessage(err)}`)
    }
  }
  const persist = (): void => {
    const text = JSON.stringify(current, null, 2) + '\n'
    queue = queue.then(() => write(text))
  }
  persist()
  return {
    snapshot: () => current,
    updateJob: (jobId, change) => {
      const existing = current.jobs.find((j) => j.id === jobId)
      if (!existing) throw new Error(`unknown job ${jobId}`)
      const updated = change(existing)
      current = withPeak({ ...current, jobs: current.jobs.map((j) => (j.id === jobId ? updated : j)) })
      persist()
      return updated
    },
    finish: (status, endedAt) => {
      current = { ...current, status, endedAt }
      persist()
    },
    flush: async () => {
      await queue
      return [...problems]
    },
  }
}
