// Run ids: <scenario>-<yyyymmdd-hhmmss>-<4 random chars>, safe as a folder name.
export const RUN_ID_SUFFIX_LENGTH = 4

/** `20261206-183000` in UTC, so ids sort by start time on any machine. */
export function formatStamp(nowMs: number): string {
  const iso = new Date(nowMs).toISOString()
  return `${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 19).replaceAll(':', '')}`
}

export function makeRunId(scenarioId: string, nowMs: number, suffix: string): string {
  return `${scenarioId}-${formatStamp(nowMs)}-${suffix.slice(0, RUN_ID_SUFFIX_LENGTH)}`
}
