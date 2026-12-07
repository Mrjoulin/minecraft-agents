// A `plan.revision` event carries the reason for a change but not which document version it belongs to.
// It is matched to the nearest new version written by the same agent, within a short time window.

/** Longest gap (ms of run time) between a revision event and the document version it explains. */
export const MATCH_WINDOW_MS = 10_000

export interface Subject {
  readonly seq: number
  readonly t: number
  readonly agent: string
}

export interface RevisionNote extends Subject {
  readonly reason: string
}

const distance = (a: Subject, b: Subject): readonly [number, number] => [
  Math.abs(a.t - b.t),
  Math.abs(a.seq - b.seq),
]

function nearest(note: RevisionNote, candidates: readonly Subject[]): Subject | null {
  const near = candidates
    .filter((s) => s.agent === note.agent && Math.abs(s.t - note.t) <= MATCH_WINDOW_MS)
    .map((s) => ({ s, d: distance(note, s) }))
    .sort((a, b) => a.d[0] - b.d[0] || a.d[1] - b.d[1])
  return near[0]?.s ?? null
}

/**
 * Reason per subject (keyed by the subject's `seq`). Every subject takes at most one note and every note
 * explains at most one subject; notes that match nothing are dropped (they still appear on the timeline).
 */
export function matchReasons(
  subjects: readonly Subject[],
  notes: readonly RevisionNote[],
): ReadonlyMap<number, string> {
  return notes.reduce<ReadonlyMap<number, string>>((taken, note) => {
    const free = subjects.filter((s) => !taken.has(s.seq))
    const hit = nearest(note, free)
    return hit === null ? taken : new Map([...taken, [hit.seq, note.reason]])
  }, new Map())
}
