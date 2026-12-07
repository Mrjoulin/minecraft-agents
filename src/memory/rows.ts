// Checking data at the database boundary: what goes in and what comes back out is parsed with zod.
import type { z } from 'zod'

/** Thrown when a value to store, or a row read back, does not match its schema. */
export class MemoryDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MemoryDataError'
  }
}

function describe(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(value)'}: ${i.message}`).join('; ')
}

/** Parses a caller's input; the message says which field is wrong. */
export function parseInput<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new MemoryDataError(`invalid ${what}: ${describe(parsed.error)}`)
  return parsed.data
}

/** Parses a row read from the database, so a damaged or hand-edited file is reported, not trusted. */
export function parseRow<S extends z.ZodType>(schema: S, row: unknown, table: string): z.output<S> {
  const parsed = schema.safeParse(row)
  if (!parsed.success) throw new MemoryDataError(`invalid row in ${table}: ${describe(parsed.error)}`)
  return parsed.data
}
