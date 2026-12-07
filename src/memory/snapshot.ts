// A bounded text view of memory for prompts: most relevant first, never longer than the budget.
// Pure: it formats what it is given and gives no advice.
import type { Episode, Scored, SocialEntry, Trust, WorldPoint } from './types.js'

export interface SnapshotInput {
  readonly now: number
  readonly points: readonly Scored<WorldPoint>[]
  readonly episodes: readonly Scored<Episode>[]
  readonly social: readonly Scored<SocialEntry>[]
  readonly trust: readonly Trust[]
}

export interface SnapshotOptions {
  /** Hard cap on the length of `text`. */
  readonly maxChars: number
}

export interface MemorySnapshot {
  readonly text: string
  /** How many lines of each section made it in. */
  readonly counts: { readonly points: number; readonly episodes: number; readonly social: number }
}

export const DEFAULT_SNAPSHOT_CHARS = 1500

/** Share of the budget each section may use; what a section leaves unused is not handed on. */
const SECTION_SHARE = { points: 0.4, episodes: 0.35, social: 0.25 } as const

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS

function formatAge(ageMs: number): string {
  const age = Math.max(0, ageMs)
  if (age < MINUTE_MS) return `${Math.floor(age / SECOND_MS)}s ago`
  if (age < HOUR_MS) return `${Math.floor(age / MINUTE_MS)}m ago`
  return `${Math.floor(age / HOUR_MS)}h ago`
}

function pointLine(p: WorldPoint, now: number): string {
  const where = `${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}`
  const dimension = p.dimension === 'overworld' ? '' : ` in ${p.dimension}`
  const sure = `${Math.round(p.confidence * 100)}% sure`
  const note = p.note ? `, ${p.note}` : ''
  return `- ${p.name} (${p.kind}) at ${where}${dimension}, seen ${formatAge(now - p.lastSeen)}, ${sure}${note}`
}

function episodeLine(e: Episode, now: number): string {
  const code = e.code ? ` [${e.code}]` : ''
  const tag = e.tag ? ` ${e.tag}:` : ''
  return `- ${formatAge(now - e.at)} ${e.kind}${tag}${code} ${e.summary}`
}

function socialLine(s: SocialEntry, now: number): string {
  const amount = s.amount === null ? '' : ` (${s.amount})`
  return `- ${formatAge(now - s.at)} ${s.agent} ${s.kind}${amount}: ${s.text}`
}

function trustLine(t: Trust): string {
  return `- ${t.agent}: trust ${t.score.toFixed(1)}`
}

/** Fills one section with whole lines while they fit in `budget` characters (newlines included). */
function fill(header: string, lines: readonly string[], budget: number): string[] {
  const kept: string[] = []
  let used = header.length + 1
  for (const line of lines) {
    used += line.length + 1
    if (used > budget) break
    kept.push(line)
  }
  return kept.length > 0 ? [header, ...kept] : []
}

export function buildSnapshot(input: SnapshotInput, { maxChars }: SnapshotOptions): MemorySnapshot {
  const budget = (share: number) => Math.floor(maxChars * share)
  const points = fill(
    'Places I know:',
    input.points.map((s) => pointLine(s.item, input.now)),
    budget(SECTION_SHARE.points),
  )
  const episodes = fill(
    'What happened to me:',
    input.episodes.map((s) => episodeLine(s.item, input.now)),
    budget(SECTION_SHARE.episodes),
  )
  const socialLines = [
    ...input.trust.map(trustLine),
    ...input.social.map((s) => socialLine(s.item, input.now)),
  ]
  const social = fill('People:', socialLines, budget(SECTION_SHARE.social))
  const text = [...points, ...episodes, ...social].join('\n')
  return {
    text,
    counts: {
      points: Math.max(0, points.length - 1),
      episodes: Math.max(0, episodes.length - 1),
      social: Math.max(0, social.length - 1),
    },
  }
}
