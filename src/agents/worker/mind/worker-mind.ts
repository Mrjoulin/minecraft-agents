// Worker mind 2.0 (task A3, docs/dragon/03-planning-and-status.md): a Mind for the agent runtime (A1).
// A mission arrives in person over the mission bus (A2); the worker answers it, writes its own step
// plan (each step one skill call), runs it, re-plans when a step fails, reports its status to whoever
// the mission names, and escalates when it is stuck. Its memory (K4) feeds its prompts.
import { workerMindSystemPrompt } from '../../prompts/index.js'
import type { AgentView, Decision, Mind } from '../../runtime/index.js'
import { askPlan } from './ask.js'
import { absorb, collectMissions, flushReport, next, takeNextMission } from './steps.js'
import { DEFAULT_WORKER_MIND_OPTIONS, type MindCore, type WorkerMindDeps } from './types.js'

export function createWorkerMind(deps: WorkerMindDeps): Mind {
  const tools = deps.tools ?? []
  const system = workerMindSystemPrompt(deps.persona, deps.skills.list(), tools)
  const options = { ...DEFAULT_WORKER_MIND_OPTIONS, ...deps.options }
  const core: MindCore = {
    deps,
    options,
    ask: (situation) =>
      askPlan(
        {
          agent: deps.agent,
          llm: deps.llm,
          system,
          tools,
          lookupRounds: options.lookupRounds,
          timeOfDay: deps.timeOfDay,
        },
        situation,
      ),
    mission: null,
    waiting: [],
    runningStep: -1,
    seenOutcome: null,
    pendingReport: null,
    says: [],
    stepsSinceReport: 0,
    failure: null,
  }
  return Object.freeze({
    async decide(view: AgentView): Promise<Decision> {
      absorb(core, view)
      collectMissions(core)
      const say = core.says.shift()
      if (say) return { kind: 'say', text: say, to: null }
      await takeNextMission(core)
      flushReport(core)
      return next(core)
    },
  })
}
