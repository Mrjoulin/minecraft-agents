/** Human-readable message for anything thrown. */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return typeof err === 'string' ? err : JSON.stringify(err)
}

/** Message with stack trace when there is one (for crash reports). */
export function errorDetail(err: unknown): string {
  return err instanceof Error && err.stack ? err.stack : errorMessage(err)
}
