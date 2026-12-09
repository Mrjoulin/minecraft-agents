// One planning exchange with the LLM (task A3): the worker may first ask for lookup tools (facts, like
// a wiki), gets the results, and then answers with its steps. Tool arguments are validated, and so are
// the steps: a plan the body would refuse is rejected here, so the LLM's retry can correct it.
import { WorkerMindReplySchema, type SkillPort, type WorkerMindReply } from '../../../contracts/index.js'
import { describeTimeOfDay, type LookupTool } from '../../../knowledge/index.js'
import { LlmCancelledError, LlmFatalError, type LlmClient } from '../../../llm/index.js'
import { workerMindPrompt, type WorkerMindSituation } from '../../prompts/index.js'
import { PlanRejectedError, stepProblems } from './step-check.js'

const MAX_RESULT_CHARS = 600
const PLAN_TEMPERATURE = 0.4
const PLAN_MAX_TOKENS = 4000

export interface AskDeps {
  readonly agent: string
  readonly llm: LlmClient
  readonly system: string
  readonly tools: readonly LookupTool<unknown>[]
  readonly skills: SkillPort
  readonly lookupRounds: number
  /** The body's `timeOfDay` in ticks; each prompt then states the time of day as a fact. */
  readonly timeOfDay?: () => number
  /** The sky as text (it can say the sun has not moved); preferred over `timeOfDay` when given. */
  readonly timeSeen?: () => string
}

/** Runs one lookup and returns a line for the next prompt; bad tool names and arguments are facts too. */
function runLookup(tools: readonly LookupTool<unknown>[], tool: string, args: unknown): string {
  const found = tools.find((t) => t.name === tool)
  if (!found) return `${tool}: no such lookup tool`
  const parsed = found.args.safeParse(args)
  if (!parsed.success) return `${tool}(${JSON.stringify(args)}): invalid arguments`
  const text = JSON.stringify(found.run(parsed.data))
  return `${tool}(${JSON.stringify(args)}) = ${text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…` : text}`
}

/** Steps only matter when the worker takes the mission or re-plans; a refusal's steps are never run. */
function carriesPlan(reply: WorkerMindReply): boolean {
  return reply.answer !== 'refuse' && reply.answer !== 'negotiate' && reply.steps.length > 0
}

function withTime(deps: AskDeps, situation: WorkerMindSituation): WorkerMindSituation {
  if (deps.timeSeen) return { ...situation, time: deps.timeSeen() }
  return deps.timeOfDay ? { ...situation, time: describeTimeOfDay(deps.timeOfDay()) } : situation
}

/** One LLM call whose reply must parse and whose steps must pass the body's form check. */
async function askOnce(
  deps: AskDeps,
  situation: WorkerMindSituation,
  signal?: AbortSignal,
): Promise<WorkerMindReply> {
  // The problems of the latest attempt, so exhausted retries end in a typed error.
  let rejected: readonly string[] = []
  try {
    return await deps.llm.askJson({
      agent: deps.agent,
      system: deps.system,
      user: workerMindPrompt(withTime(deps, situation), deps.skills.places()),
      parse: (raw) => {
        rejected = []
        const reply = WorkerMindReplySchema.parse(raw)
        rejected = carriesPlan(reply) ? stepProblems(deps.skills, reply.steps) : []
        if (rejected.length > 0) throw new PlanRejectedError(rejected)
        return reply
      },
      temperature: PLAN_TEMPERATURE,
      maxTokens: PLAN_MAX_TOKENS,
      signal,
    })
  } catch (err) {
    // The client wraps its last complaint in a generic error; hand the caller the typed one. A
    // cancelled call is not a rejected plan: it propagates so the runtime can drop the decision.
    if (rejected.length > 0 && !(err instanceof LlmFatalError) && !(err instanceof LlmCancelledError))
      throw new PlanRejectedError(rejected)
    throw err
  }
}

/** Asks for a reply; answers lookup requests up to `lookupRounds` times before the final reply. */
export async function askPlan(
  deps: AskDeps,
  situation: WorkerMindSituation,
  signal?: AbortSignal,
): Promise<WorkerMindReply> {
  let current = situation
  for (let round = 0; ; round++) {
    const reply = await askOnce(deps, current, signal)
    const wantsFacts = reply.lookups.length > 0 && reply.steps.length === 0
    if (!wantsFacts || round >= deps.lookupRounds) return reply
    const results = reply.lookups.map((l) => runLookup(deps.tools, l.tool, l.args))
    current = {
      ...current,
      lookups: [...current.lookups, ...results],
      trigger: 'Your lookup results are in. Now plan.',
      mustAnswer: current.mustAnswer && reply.answer === null,
    }
  }
}
