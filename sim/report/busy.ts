// Idle share and parallelism from skill and LLM timing (docs/dragon/01 §1.5). All times are run time `t`
// (wall ms since the run started), the clock the events share.
//
// Definitions:
//  - An agent is BUSY while a skill runs (skill.start .. skill.end) or while an LLM call is pending
//    (the call's `ms` before its `llm` event). Overlapping busy spans of one agent are merged.
//  - The WINDOW is the same for every agent: from the first busy moment of any agent to the end of the run
//    (`run.end`, else the last event). Server start-up before that is not counted against anyone.
//  - Idle share of a run = mean over agents of (1 - busy time in the window / window length).
//  - Parallelism = time-weighted mean, over the window, of the number of agents with a skill running
//    ("mission work"; pending LLM calls do not count as work in the world).
import type { RunEvent } from '../../src/contracts/index.js'
import { asNumber, asString, eventsOf } from './fields.js'
import type { Maybe } from './types.js'

interface Span {
  readonly from: number
  readonly to: number
}

interface AgentSpans {
  readonly skills: readonly Span[]
  readonly llm: readonly Span[]
}

/** End of the run in run time: the `run.end` event, else the latest event. */
function runEndT(events: readonly RunEvent[]): number {
  const end = events.find((e) => e.kind === 'run.end')
  return end?.t ?? events.reduce((latest, e) => Math.max(latest, e.t), 0)
}

/** Merges overlapping spans into a sorted disjoint list. */
function mergeSpans(spans: readonly Span[]): readonly Span[] {
  const sorted = [...spans].filter((s) => s.to > s.from).sort((a, b) => a.from - b.from)
  const merged: Span[] = []
  for (const span of sorted) {
    const last = merged[merged.length - 1]
    if (last !== undefined && span.from <= last.to)
      merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, span.to) }
    else merged.push(span)
  }
  return merged
}

const totalLength = (spans: readonly Span[]): number => spans.reduce((sum, s) => sum + (s.to - s.from), 0)

function skillSpans(events: readonly RunEvent[], end: number): ReadonlyMap<string, readonly Span[]> {
  const open = new Map<string, number[]>()
  const spans = new Map<string, Span[]>()
  const add = (agent: string, span: Span): void => {
    spans.set(agent, [...(spans.get(agent) ?? []), span])
  }
  for (const event of events) {
    const agent = asString(event.agent)
    const skill = asString(event.skill)
    if (agent === null || skill === null) continue
    const key = `${agent}\u0000${skill}`
    if (event.kind === 'skill.start') open.set(key, [...(open.get(key) ?? []), event.t])
    if (event.kind !== 'skill.end') continue
    const [started, ...rest] = open.get(key) ?? []
    open.set(key, rest)
    const took = asNumber(event.took)
    const from = started ?? (took === null ? null : event.t - took)
    if (from !== null) add(agent, { from: Math.max(0, from), to: event.t })
  }
  for (const [key, starts] of open)
    for (const from of starts) add(key.split('\u0000')[0] ?? '', { from, to: Math.max(end, from) })
  return spans
}

/** Busy spans per agent: running skills and pending LLM calls. */
function collectSpans(events: readonly RunEvent[]): ReadonlyMap<string, AgentSpans> {
  const end = runEndT(events)
  const skills = skillSpans(events, end)
  const llm = new Map<string, Span[]>()
  for (const event of events) {
    const agent = asString(event.agent)
    const ms = asNumber(event.ms)
    if (event.kind !== 'llm' || agent === null || ms === null) continue
    llm.set(agent, [...(llm.get(agent) ?? []), { from: Math.max(0, event.t - ms), to: event.t }])
  }
  const idleOnly = eventsOf(events, 'agent.idle').map((e) => e.agent)
  const agents = new Set([...skills.keys(), ...llm.keys(), ...idleOnly])
  return new Map([...agents].map((a) => [a, { skills: skills.get(a) ?? [], llm: llm.get(a) ?? [] }]))
}

function windowOf(spans: ReadonlyMap<string, AgentSpans>, end: number): Span | null {
  const starts = [...spans.values()].flatMap((s) => [...s.skills, ...s.llm].map((x) => x.from))
  if (starts.length === 0) return null
  const from = Math.min(...starts)
  return end > from ? { from, to: end } : null
}

const clip = (spans: readonly Span[], window: Span): readonly Span[] =>
  spans.map((s) => ({ from: Math.max(s.from, window.from), to: Math.min(s.to, window.to) }))

/** Mean idle share over agents; null when no agent has any skill or LLM timing. */
export function idleShare(events: readonly RunEvent[]): Maybe {
  const spans = collectSpans(events)
  const window = windowOf(spans, runEndT(events))
  if (window === null) return null
  const length = window.to - window.from
  const shares = [...spans.values()].map((a) => {
    const busy = totalLength(mergeSpans(clip([...a.skills, ...a.llm], window)))
    return Math.min(1, Math.max(0, 1 - busy / length))
  })
  return shares.length === 0 ? null : shares.reduce((a, b) => a + b, 0) / shares.length
}

/** Average number of agents with a skill running at once; null when no skill ran. */
export function parallelism(events: readonly RunEvent[]): Maybe {
  const spans = collectSpans(events)
  const window = windowOf(spans, runEndT(events))
  const perAgent = [...spans.values()].map((a) => mergeSpans(clip(a.skills, window ?? { from: 0, to: 0 })))
  if (window === null || perAgent.every((s) => s.length === 0)) return null
  const busyAgentMs = perAgent.reduce((sum, s) => sum + totalLength(s), 0)
  return busyAgentMs / (window.to - window.from)
}
