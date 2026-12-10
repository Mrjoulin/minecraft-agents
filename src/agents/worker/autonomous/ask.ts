// One exchange with the LLM for the autonomous worker (task A7): it may first ask for lookups (facts, like
// a wiki), then answers with ONE action. An action the body would refuse goes back to the model for a
// retry; code never edits it (rule 2).
import type { SkillPort } from '../../../contracts/index.js'
import type { LookupTool } from '../../../knowledge/index.js'
import { LlmCancelledError, LlmFatalError, type LlmClient } from '../../../llm/index.js'
import {
  AutonomousReplySchema,
  autonomousWorkerPrompt,
  type AutonomousReply,
  type AutonomousSituation,
} from '../../prompts/index.js'

const MAX_RESULT_CHARS = 600
const TEMPERATURE = 0.4
const MAX_TOKENS = 3000

/** The model kept choosing an action the body refuses; `problem` says why. */
export class ActionRejectedError extends Error {
  readonly problem: string

  constructor(problem: string) {
    super(`your action was not accepted and nothing was run: ${problem}`)
    this.name = 'ActionRejectedError'
    this.problem = problem
  }
}

export interface AskDeps {
  readonly agent: string
  readonly llm: LlmClient
  readonly system: string
  readonly skills: SkillPort
  readonly tools: readonly LookupTool<unknown>[]
  readonly lookupRounds: number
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

async function askOnce(
  deps: AskDeps,
  situation: AutonomousSituation,
  signal: AbortSignal,
): Promise<AutonomousReply> {
  // The latest attempt's problem, so exhausted retries end in a typed error.
  const seen: { problem: string | null } = { problem: null }
  try {
    return await deps.llm.askJson({
      agent: deps.agent,
      system: deps.system,
      user: autonomousWorkerPrompt(situation, deps.skills.places()),
      parse: (raw) => {
        seen.problem = null
        const reply = AutonomousReplySchema.parse(raw)
        const checked = reply.action ? deps.skills.check(reply.action.skill, reply.action.args) : null
        if (checked && !checked.ok) {
          seen.problem = `${reply.action?.skill}: ${checked.problem}`
          throw new ActionRejectedError(seen.problem)
        }
        return reply
      },
      temperature: TEMPERATURE,
      maxTokens: MAX_TOKENS,
      signal,
    })
  } catch (err) {
    // The client wraps its last complaint in a generic error; hand the caller the typed one.
    if (seen.problem && !(err instanceof LlmFatalError) && !(err instanceof LlmCancelledError))
      throw new ActionRejectedError(seen.problem)
    throw err
  }
}

/** Asks for a reply; answers lookup requests up to `lookupRounds` times before the final reply. */
export async function askAutonomous(
  deps: AskDeps,
  situation: AutonomousSituation,
  signal: AbortSignal,
): Promise<AutonomousReply> {
  let current = situation
  for (let round = 0; ; round++) {
    const reply = await askOnce(deps, current, signal)
    const wantsFacts = reply.lookups.length > 0 && reply.action === null
    if (!wantsFacts || round >= deps.lookupRounds) return reply
    const results = reply.lookups.map((l) => runLookup(deps.tools, l.tool, l.args))
    current = { ...current, lookups: [...current.lookups, ...results] }
  }
}
