// Autonomous worker mind (task A7, docs/dragon/10-autonomous-workers.md): a Mind for the agent runtime.
// Each decision it looks around, takes any new order from the mission bus, asks the LLM ONE question
// ("what do you do next?") and hands back ONE action (a skill call), a spoken line or a short wait.
// The result of that action comes back in the next decision's view and goes into the next prompt.
import { errorMessage } from '../../../runtime/index.js'
import { autonomousWorkerSystemPrompt } from '../../prompts/index.js'
import type { AgentView, Decision } from '../../runtime/index.js'
import type { WorkerMind } from '../mind/index.js'
import { ActionRejectedError, askAutonomous } from './ask.js'
import { answerCall, collect, takeOrder } from './orders.js'
import { applyReply, SHORT_WAIT_MS } from './reply.js'
import { flushReport } from './reports.js'
import { lastOf, outcomeLine, situationOf } from './situation.js'
import { DEFAULT_AUTONOMOUS_OPTIONS, type AutonomousCore, type AutonomousWorkerDeps } from './types.js'

function createCore(deps: AutonomousWorkerDeps): AutonomousCore {
  const tools = deps.tools ?? []
  const options = { ...DEFAULT_AUTONOMOUS_OPTIONS, ...deps.options }
  const system = autonomousWorkerSystemPrompt(deps.persona, deps.skills.list(), tools)
  const askDeps = {
    agent: deps.agent,
    llm: deps.llm,
    system,
    skills: deps.skills,
    tools,
    lookupRounds: options.lookupRounds,
  }
  return {
    deps,
    options,
    ask: (situation, signal) => askAutonomous(askDeps, situation, signal),
    order: null,
    waiting: [],
    calls: [],
    queue: [],
    recent: [],
    heard: [],
    seenOutcome: null,
    lastSpoken: '',
    pendingReport: null,
    lastBlocked: null,
  }
}

/** Takes in how the action the worker started last ended. */
function absorb(core: AutonomousCore, view: AgentView): void {
  const last = view.last
  if (!last || last === core.seenOutcome) return
  core.seenOutcome = last
  core.recent = lastOf(core.recent, outcomeLine(last), core.options.recentLimit)
  const { result } = last
  core.deps.memory?.note(
    result.ok ? 'skill' : 'failure',
    result.ok ? `${last.skill} worked` : `${last.skill} failed: ${result.detail}`,
    result.ok ? undefined : result.code,
  )
}

/** A failed LLM call is a wait, never a crash: the loop asks again later. */
function afterFailure(core: AutonomousCore, err: unknown, signal: AbortSignal): Decision {
  // The runtime cancelled this decision itself (an alert, the run ending): it drops whatever we return.
  if (signal.aborted) throw err
  const { deps, options } = core
  if (err instanceof ActionRejectedError) {
    core.recent = lastOf(core.recent, `(not run) ${err.problem}`, options.recentLimit)
    return { kind: 'wait', ms: SHORT_WAIT_MS, why: 'my last action was not accepted' }
  }
  deps.record('error', { agent: deps.agent, where: 'autonomous mind', message: errorMessage(err) })
  return { kind: 'wait', ms: options.errorWaitMs, why: 'could not think; trying again later' }
}

async function think(core: AutonomousCore, signal: AbortSignal): Promise<void> {
  if (core.waiting.length > 0) return takeOrder(core, signal)
  if (core.calls.length > 0) return answerCall(core, signal)
  applyReply(core, await core.ask(situationOf(core), signal))
}

export function createAutonomousWorkerMind(deps: AutonomousWorkerDeps): WorkerMind {
  const core = createCore(deps)
  return Object.freeze({
    hear: (from: string, text: string) => {
      core.heard = lastOf(core.heard, { from, text }, core.options.heardLimit)
    },
    async decide(view: AgentView, signal: AbortSignal): Promise<Decision> {
      absorb(core, view)
      collect(core)
      // A new order or call changes what the worker should do: what was decided before is stale.
      if (core.waiting.length > 0 || core.calls.length > 0) core.queue = []
      flushReport(core)
      const queued = core.queue.shift()
      if (queued) return queued
      try {
        await think(core, signal)
      } catch (err) {
        return afterFailure(core, err, signal)
      }
      return core.queue.shift() ?? { kind: 'wait', ms: SHORT_WAIT_MS, why: 'nothing decided' }
    },
  })
}
