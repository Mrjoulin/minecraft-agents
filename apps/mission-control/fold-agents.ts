// The per-agent half of the event fold: what each agent is doing, said and reported.
import type { RunEvent } from '../../src/contracts/index.js'
import { agentOf, clip, num, obj, str, strings } from './payload.js'
import type { AgentSummary, Alert, RunFold } from './summary-types.js'

const MAX_ALERTS = 30
const DONE_STEPS = new Set(['done', 'skipped'])

function blankAgent(name: string): AgentSummary {
  return {
    name,
    task: null,
    step: null,
    report: null,
    said: null,
    skill: null,
    failStreak: null,
    flag: null,
    flagMs: 0,
    deaths: 0,
    health: null,
  }
}

/** Applies `change` to the named agent (created on first sight) and returns the new fold. */
function withAgent(fold: RunFold, name: string, change: (a: AgentSummary) => AgentSummary): RunFold {
  const current = fold.agents[name] ?? blankAgent(name)
  return { ...fold, agents: { ...fold.agents, [name]: change(current) } }
}

/** Adds an alert, keeping only the latest ones. */
export function withAlert(fold: RunFold, alert: Alert): RunFold {
  return { ...fold, alerts: [...fold.alerts, alert].slice(-MAX_ALERTS) }
}

type Handler = (fold: RunFold, event: RunEvent) => RunFold

/** Runs `change` for events that name an agent; other events leave the fold alone. */
function forAgent(change: (a: AgentSummary, event: RunEvent) => AgentSummary): Handler {
  return (fold, event) => {
    const name = agentOf(event)
    return name === null ? fold : withAgent(fold, name, (a) => change(a, event))
  }
}

const skillStart = forAgent((a, e) => ({
  ...a,
  skill: { name: str(e.skill) ?? 'unknown', ok: null, code: null },
  flag: null,
  flagMs: 0,
}))

const skillEnd = forAgent((a, e) => {
  const name = str(e.skill) ?? 'unknown'
  const ok = e.ok === true
  const previous = a.failStreak?.skill === name ? a.failStreak.count : 0
  return {
    ...a,
    skill: { name, ok, code: str(e.code) },
    failStreak: ok ? null : { skill: name, count: previous + 1 },
    flag: null,
    flagMs: 0,
  }
})

const speech = forAgent((a, e) => {
  const text = str(e.text)
  return text === null ? a : { ...a, said: clip(text) }
})

const status = forAgent((a, e) => ({ ...a, health: num(e.health) ?? a.health }))

const planTask: Handler = (fold, event) => {
  const task = obj(event.task)
  const id = str(task.id)
  const owner = str(task.owner) ?? agentOf(event)
  if (id === null || owner === null) return fold
  const text = clip(str(task.objective) ?? id)
  return withAgent(fold, owner, (a) => ({ ...a, task: { id, text, status: str(task.status) } }))
}

const planWorker = forAgent((a, e) => {
  const plan = obj(e.plan)
  const steps = Array.isArray(plan.steps) ? plan.steps.map(obj) : []
  const current = steps.find((s) => s.status === 'running') ?? steps.find((s) => s.status === 'todo')
  const done = steps.filter((s) => DONE_STEPS.has(String(s.status))).length
  const text = str(current?.do)
  return {
    ...a,
    step: { taskId: str(plan.task), text: text === null ? null : clip(text), done, total: steps.length },
  }
})

const planReport = forAgent((a, e) => {
  const report = obj(e.report)
  const progress = str(report.progress)
  if (progress === null) return a
  const next = {
    task: str(report.task),
    status: str(report.status),
    progress: clip(progress),
    blockers: strings(report.blockers),
  }
  return { ...a, report: next }
})

const flagged = (flag: 'idle' | 'stuck') => forAgent((a, e) => ({ ...a, flag, flagMs: num(e.ms) ?? 0 }))

const death: Handler = (fold, event) => {
  const name = agentOf(event)
  const cause = str(event.cause) ?? 'unknown cause'
  const next = { ...fold, deaths: fold.deaths + 1 }
  const alert: Alert = {
    kind: 'death',
    agent: name,
    text: `${name ?? 'an agent'} died: ${clip(cause)}`,
    t: event.t,
  }
  const alerted = withAlert(next, alert)
  return name === null ? alerted : withAgent(alerted, name, (a) => ({ ...a, deaths: a.deaths + 1 }))
}

/** Handlers for the event kinds that change what one agent is shown doing. */
export const AGENT_HANDLERS: Readonly<Record<string, Handler>> = {
  'skill.start': skillStart,
  'skill.end': skillEnd,
  speech,
  status,
  'plan.task': planTask,
  'plan.worker': planWorker,
  'plan.report': planReport,
  'agent.idle': flagged('idle'),
  'agent.stuck': flagged('stuck'),
  death,
}
