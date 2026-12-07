// Pure fold of a run's events into the state Mission Control shows. Unknown kinds and odd payloads are
// tolerated: the fold only ever reads fields through the safe readers in payload.ts.
import { RUN_STATUSES, type RunEvent, type RunStatus } from '../../src/contracts/index.js'
import { AGENT_HANDLERS, withAlert } from './fold-agents.js'
import { agentOf, clip, num, obj, str } from './payload.js'
import type { RunFold } from './summary-types.js'

type Handler = (fold: RunFold, event: RunEvent) => RunFold

export const EMPTY_FOLD: RunFold = Object.freeze({
  scenario: null,
  kind: null,
  variant: null,
  seed: null,
  runId: null,
  ended: null,
  eventCount: 0,
  lastT: 0,
  gameMs: null,
  milestones: [],
  llm: { calls: 0, tokens: 0, ms: 0, errors: 0 },
  deaths: 0,
  assists: 0,
  strategy: null,
  revisionReason: null,
  agents: {},
  alerts: [],
})

const isRunStatus = (value: unknown): value is RunStatus => RUN_STATUSES.some((status) => status === value)

const runStart: Handler = (fold, e) => ({
  ...fold,
  runId: str(e.runId),
  scenario: str(e.scenario),
  // The event's own `kind` field is the event kind, so the scenario kind has to travel under another name.
  kind: str(e.scenarioKind),
  variant: str(e.variant),
  seed: num(e.seed),
})

const runEnd: Handler = (fold, e) => {
  const status = isRunStatus(e.status) ? e.status : 'error'
  return { ...fold, ended: { status, reason: str(e.reason) ?? '' } }
}

const milestone: Handler = (fold, e) => {
  const id = str(e.id)
  if (id === null) return fold
  const reached = { id, gameMs: num(e.gameMs) ?? 0 }
  return { ...fold, milestones: [...fold.milestones.filter((m) => m.id !== id), reached] }
}

const llm: Handler = (fold, e) => ({
  ...fold,
  llm: {
    ...fold.llm,
    calls: fold.llm.calls + 1,
    tokens: fold.llm.tokens + (num(e.tokens) ?? 0),
    ms: fold.llm.ms + (num(e.ms) ?? 0),
  },
})

const error: Handler = (fold, e) => {
  const where = str(e.where)
  const isLlm = where === 'llm'
  const message = clip(str(e.message) ?? 'error')
  const counted = isLlm ? { ...fold, llm: { ...fold.llm, errors: fold.llm.errors + 1 } } : fold
  return withAlert(counted, {
    kind: isLlm ? 'llm-error' : 'error',
    agent: agentOf(e),
    text: where === null ? message : `${where}: ${message}`,
    t: e.t,
  })
}

const assist: Handler = (fold) => ({ ...fold, assists: fold.assists + 1 })

const strategy: Handler = (fold, e) => {
  const s = obj(e.strategy)
  const approach = str(s.approach)
  const goal = str(s.goal)
  if (approach === null && goal === null) return fold
  const reason = str(obj(s.revision).reason)
  return {
    ...fold,
    strategy: {
      version: num(s.version),
      goal: goal === null ? null : clip(goal),
      approach: approach === null ? null : clip(approach),
    },
    revisionReason: reason === null ? fold.revisionReason : clip(reason),
  }
}

const revision: Handler = (fold, e) => {
  const reason = str(e.reason)
  return reason === null ? fold : { ...fold, revisionReason: clip(reason) }
}

const HANDLERS: ReadonlyMap<string, Handler> = new Map(
  Object.entries({
    ...AGENT_HANDLERS,
    'run.start': runStart,
    'run.end': runEnd,
    milestone,
    llm,
    error,
    'gm.assist': assist,
    'plan.strategy': strategy,
    'plan.revision': revision,
  }),
)

/** Folds one event into the run state; returns a new state and never throws on odd payloads. */
function foldEvent(fold: RunFold, event: RunEvent): RunFold {
  const seen = num(event.gameMs)
  const base: RunFold = {
    ...fold,
    eventCount: fold.eventCount + 1,
    lastT: Math.max(fold.lastT, event.t),
    gameMs: seen === null ? fold.gameMs : Math.max(fold.gameMs ?? 0, seen),
  }
  // A Map, so a kind such as "constructor" cannot reach Object.prototype.
  return HANDLERS.get(event.kind)?.(base, event) ?? base
}

/** Folds a batch of events in order. */
export function foldEvents(fold: RunFold, events: readonly RunEvent[]): RunFold {
  return events.reduce(foldEvent, fold)
}
