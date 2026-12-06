// The commander's planning mind (A4): one LLM call returns the strategy and the task assignment;
// code checks form only (schemas, team, cycles, real game names). Revisions are trigger-driven with
// an anti-thrash guard, and every revision names what changed (docs/dragon/03 §3.3-3.4).
import { z } from 'zod'
import {
  StrategySchema,
  TaskSchema,
  dependencyCycles,
  type Criterion,
  type Strategy,
  type Task,
} from '../../contracts/index.js'
import type { Facts } from '../../knowledge/index.js'
import type { LlmClient } from '../../llm/index.js'
import { commanderStrategyPrompt, type StrategySituation } from '../prompts/index.js'

interface PlanDraft {
  readonly thought: string
  readonly strategy: Strategy
  readonly tasks: readonly Task[]
}

const STRATEGY_MAX_TOKENS = 3000
const STATUS = z.enum(['planned', 'active', 'done', 'failed', 'dropped'])

const ReplySchema = z.object({
  thought: z.unknown().optional(),
  approach: z.string().min(1),
  milestones: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
        doneWhen: z.unknown(),
        status: STATUS.default('planned'),
      }),
    )
    .min(1),
  assumptions: z.array(z.string()).optional(),
  risks: z.array(z.string()).optional(),
  tasks: z.array(z.record(z.string(), z.unknown())).optional(),
})

/** Only `has` criteria name items the fact tool can verify; blocks and entities are checked by the GM. */
function itemNames(c: Criterion): readonly string[] {
  if (c.op === 'has') return [c.item]
  if (c.op === 'all' || c.op === 'any') return c.of.flatMap(itemNames)
  return []
}

/** Form, not content: schemas, owners, milestone refs, cycles, unique ids, real item names. */
export function checkPlanForm(
  strategy: Strategy,
  tasks: readonly Task[],
  facts: Facts,
  team: readonly string[],
): readonly string[] {
  const problems: string[] = []
  const milestones = new Set(strategy.milestones.map((m) => m.id))
  if (tasks.some((t) => !team.includes(t.owner))) problems.push('a task owner is not on the team')
  if (tasks.some((t) => !milestones.has(t.milestone))) problems.push('a task points at an unknown milestone')
  const ids = tasks.map((t) => t.id)
  if (new Set(ids).size !== ids.length) problems.push('duplicate task ids')
  const cycles = dependencyCycles(tasks)
  if (cycles.length > 0) problems.push(`dependency cycle at ${cycles.join(', ')}`)
  for (const name of [...strategy.milestones, ...tasks].flatMap((m) => itemNames(m.doneWhen)))
    if (!facts.isItem(name)) problems.push(`no such item: ${name}`)
  return problems
}

function toStrategy(
  reply: z.infer<typeof ReplySchema>,
  situation: StrategySituation,
  version: number,
): Strategy {
  return StrategySchema.parse({
    version,
    goal: situation.goal,
    approach: reply.approach,
    milestones: reply.milestones.map((m) => ({
      id: m.id,
      text: m.text,
      doneWhen: m.doneWhen,
      status: m.status,
    })),
    assumptions: reply.assumptions ?? [],
    risks: reply.risks ?? [],
    revision: null,
  })
}

function toTasks(reply: z.infer<typeof ReplySchema>): readonly Task[] {
  return (reply.tasks ?? []).map((t) =>
    TaskSchema.parse({ dependsOn: [], deadline: null, status: 'assigned', ...t }),
  )
}

export interface StrategyMind {
  /** One call, one draft: strategy plus assignment; throws on form violations so askJson retries. */
  write(situation: StrategySituation): Promise<PlanDraft>
}

export function createStrategyMind(llm: LlmClient, facts: Facts, system: string): StrategyMind {
  return {
    async write(situation) {
      const version = (situation.strategy?.version ?? 0) + 1
      return llm.askJson({
        agent: 'Commander',
        system,
        user: commanderStrategyPrompt(situation),
        parse: (raw) => {
          const reply = ReplySchema.parse(raw)
          const strategy = toStrategy(reply, situation, version)
          const tasks = toTasks(reply)
          const problems = checkPlanForm(strategy, tasks, facts, situation.team)
          if (problems.length > 0) throw new Error(`plan form: ${problems.join('; ')}`)
          return { thought: asText(reply.thought), strategy, tasks }
        },
        maxTokens: STRATEGY_MAX_TOKENS,
      })
    },
  }
}

const asText = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return value ? JSON.stringify(value) : ''
}

const DEFAULT_MIN_REVISION_MS = 3 * 60 * 1000

export interface RevisionTrigger {
  readonly reason: string
  readonly critical: boolean
}

/** Non-critical revisions wait out the anti-thrash interval; critical ones (death, lost gear, a
 * failed milestone) go straight through (docs/dragon/03 §3.4). */
export function mayRevise(
  lastRevisionAt: number,
  now: number,
  trigger: RevisionTrigger,
  minRevisionMs: number = DEFAULT_MIN_REVISION_MS,
): boolean {
  return trigger.critical || now - lastRevisionAt >= minRevisionMs
}

export interface DocChange {
  readonly path: string
  readonly before: unknown
  readonly after: unknown
}

/** What changed between two strategy versions (temporary local diff until K3's diffDocs merges). */
export function diffStrategy(before: Strategy | null, after: Strategy): readonly DocChange[] {
  if (!before)
    return [{ path: 'strategy', before: null, after: { version: after.version, approach: after.approach } }]
  const changes: DocChange[] = []
  if (before.approach !== after.approach)
    changes.push({ path: 'approach', before: before.approach, after: after.approach })
  const was = new Map(before.milestones.map((m) => [m.id, m]))
  for (const m of after.milestones) {
    const old = was.get(m.id)
    if (!old) {
      changes.push({ path: `milestones.${m.id}`, before: null, after: { text: m.text, status: m.status } })
      continue
    }
    if (old.text !== m.text)
      changes.push({ path: `milestones.${m.id}.text`, before: old.text, after: m.text })
    if (old.status !== m.status)
      changes.push({ path: `milestones.${m.id}.status`, before: old.status, after: m.status })
  }
  return changes
}
