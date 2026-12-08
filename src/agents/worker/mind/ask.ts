// One planning exchange with the LLM (task A3): the worker may first ask for lookup tools (facts, like
// a wiki), gets the results, and then answers with its steps. Tool arguments are validated.
import { WorkerMindReplySchema, type WorkerMindReply } from '../../../contracts/index.js'
import { describeTimeOfDay, type LookupTool } from '../../../knowledge/index.js'
import type { LlmClient } from '../../../llm/index.js'
import { workerMindPrompt, type WorkerMindSituation } from '../../prompts/index.js'

const MAX_RESULT_CHARS = 600
const PLAN_TEMPERATURE = 0.4
const PLAN_MAX_TOKENS = 4000

export interface AskDeps {
  readonly agent: string
  readonly llm: LlmClient
  readonly system: string
  readonly tools: readonly LookupTool<unknown>[]
  readonly lookupRounds: number
  /** The body's `timeOfDay` in ticks; each prompt then states the time of day as a fact. */
  readonly timeOfDay?: () => number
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

/** Asks for a reply; answers lookup requests up to `lookupRounds` times before the final reply. */
export async function askPlan(deps: AskDeps, situation: WorkerMindSituation): Promise<WorkerMindReply> {
  let current = situation
  for (let round = 0; ; round++) {
    const reply = await deps.llm.askJson({
      agent: deps.agent,
      system: deps.system,
      user: workerMindPrompt(
        deps.timeOfDay ? { ...current, time: describeTimeOfDay(deps.timeOfDay()) } : current,
      ),
      parse: (raw) => WorkerMindReplySchema.parse(raw),
      temperature: PLAN_TEMPERATURE,
      maxTokens: PLAN_MAX_TOKENS,
    })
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
