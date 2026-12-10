// Worker mind 2.0 (task A3, docs/dragon/03-planning-and-status.md): a Mind for the agent runtime (A1).
// A mission arrives in person over the mission bus (A2); the worker answers it, writes its own step
// plan (each step one skill call), runs it, re-plans when a step fails, reports its status to whoever
// the mission names, and escalates when it is stuck. Its memory (K4) feeds its prompts.
import { workerMindSystemPrompt } from '../../prompts/index.js'
import type { AgentView, Decision } from '../../runtime/index.js'
import { askPlan } from './ask.js'
import { answerMeets, endHoldOnMission, errandDecision } from './meet.js'
import { absorb, collectMissions, flushReport, next, takeNextMission } from './steps.js'
import { answerSaid, receiveSaid } from './said.js'
import { DEFAULT_WORKER_MIND_OPTIONS, type MindCore, type WorkerMind, type WorkerMindDeps } from './types.js'

/** The mind's starting state: no mission, nothing heard, nothing to report. */
function createCore(deps: WorkerMindDeps): MindCore {
  const tools = deps.tools ?? []
  const system = workerMindSystemPrompt(deps.persona, deps.skills.list(), tools)
  const options = { ...DEFAULT_WORKER_MIND_OPTIONS, ...deps.options }
  const askDeps = {
    agent: deps.agent,
    llm: deps.llm,
    system,
    tools,
    skills: deps.skills,
    lookupRounds: options.lookupRounds,
    timeOfDay: deps.timeOfDay,
    timeSeen: deps.timeSeen,
  }
  return {
    deps,
    options,
    ask: (situation, signal) => askPlan(askDeps, situation, signal),
    mission: null,
    waiting: [],
    runningStep: -1,
    seenOutcome: null,
    pendingReport: null,
    says: [],
    stepsSinceReport: 0,
    failure: null,
    meets: [],
    said: [],
    errand: null,
    holdUntil: 0,
    interrupted: false,
    // Seeded in the past so the first ask for work and the first ask for a way around fire at once.
    askedForWorkAt: deps.clock.now() - options.askWorkMs,
    asksForWork: 0,
    lastSaid: null,
    blockedAskedAt: deps.clock.now() - options.blockedReplanMs,
    blockedAsks: 0,
    blockedEpisodes: 0,
    lastSeenReportTo: null,
    returnNeeded: false,
    returnWalking: false,
    pendingRound: null,
    roundAsks: 0,
    fallbackRound: null,
    fallbackWalkedAt: 0,
  }
}

export function createWorkerMind(deps: WorkerMindDeps): WorkerMind {
  const core = createCore(deps)
  return Object.freeze({
    hear: (from: string, text: string) => {
      receiveSaid(core, from, text)
    },
    async decide(view: AgentView, signal: AbortSignal): Promise<Decision> {
      // Collect first: whether a request to meet arrived tells `absorb` why a step was cancelled.
      core.lastSaid = view.lastSaid
      collectMissions(core)
      absorb(core, view)
      // A spoken line goes out when the body is between steps, as when the runtime asked one decision
      // at a time: a line uttered while a skill is unsettled comes out at the wrong place and time.
      const say = core.says[0]
      if (say && core.runningStep < 0 && !core.errand?.running) {
        core.says.shift()
        return { kind: 'say', text: say, to: null }
      }
      endHoldOnMission(core)
      await takeNextMission(core, signal)
      await answerMeets(core, signal)
      await answerSaid(core, signal)
      flushReport(core)
      return errandDecision(core) ?? (await next(core, signal, view.alert))
    },
  })
}
