import { z } from 'zod'
import { FAILURE_CODES } from './skills.js'
import { StatusReportSchema, StrategySchema, TaskSchema, WorkerPlanSchema } from './plans.js'
import { MissionPacketSchema, MissionResponseSchema } from './missions.js'
import { RUN_STATUSES } from './runs.js'

/** Every kind of event written to a run log. Dashboards and metrics read nothing else. */
export const EVENT_KINDS = [
  // prototype
  'speech',
  'thought',
  'action',
  'observation',
  'belief',
  'incentive',
  'gm',
  'error',
  'status',
  'llm',
  'guard',
  'trait',
  'hut',
  'daylight',
  'reveal',
  'viewer',
  'body',
  'place',
  // skills (docs/dragon/04-skills.md)
  'skill.start',
  'skill.progress',
  'skill.end',
  // missions (docs/dragon/02-architecture.md §2.4)
  'mission.issued',
  'mission.answered',
  'mission.reported',
  'mission.done',
  'mission.failed',
  'briefing',
  'meet.request',
  'order.failed',
  // plans (docs/dragon/03-planning-and-status.md §3.7)
  'plan.strategy',
  'plan.task',
  'plan.worker',
  'plan.report',
  'plan.revision',
  // measurement and alerts (docs/dragon/06-simulation-and-testing.md §6.6)
  'milestone',
  'agent.idle',
  'agent.stuck',
  'death',
  'gm.assist',
  // demo runs (spectators who join a watched run)
  'spectator.joined',
  // scenario runs (docs/dragon/06-simulation-and-testing.md §6.5)
  'run.start',
  'run.end',
  'team.setup',
] as const

export type EventKind = (typeof EVENT_KINDS)[number]

export type EventData = Readonly<Record<string, unknown>>

/** One line of a run log: the payload plus run time `t` (ms since the run started) and `kind`. */
export const RunEventSchema = z.looseObject({ t: z.number(), kind: z.string() })

export type RunEvent = z.infer<typeof RunEventSchema>

export type RecordEvent = (kind: EventKind, data?: EventData) => RunEvent

const agent = z.string().min(1).max(32)

/** Payload schemas for the structured event kinds; kinds without an entry carry free-form data. */
export const EVENT_PAYLOADS = {
  'skill.start': z.object({ agent, skill: z.string(), args: z.unknown() }),
  'skill.end': z.object({
    agent,
    skill: z.string(),
    ok: z.boolean(),
    code: z.enum(FAILURE_CODES).nullable().default(null),
    took: z.number().min(0),
  }),
  'mission.issued': z.object({ agent, mission: MissionPacketSchema }),
  'mission.answered': z.object({ agent, response: MissionResponseSchema }),
  'mission.reported': z.object({ agent, to: agent, report: StatusReportSchema }),
  'mission.done': z.object({ agent, to: agent, report: StatusReportSchema }),
  'mission.failed': z.object({ agent, to: agent, report: StatusReportSchema }),
  'plan.strategy': z.object({ agent, strategy: StrategySchema }),
  'plan.task': z.object({ agent, task: TaskSchema }),
  'plan.worker': z.object({ agent, plan: WorkerPlanSchema }),
  'plan.report': z.object({ agent, to: agent, report: StatusReportSchema }),
  'plan.revision': z.object({
    agent,
    document: z.enum(['strategy', 'worker']),
    reason: z.string(),
    diff: z.unknown(),
  }),
  milestone: z.object({ id: z.string(), gameMs: z.number().min(0) }),
  'agent.idle': z.object({ agent, ms: z.number().min(0) }),
  'agent.stuck': z.object({ agent, ms: z.number().min(0), skill: z.string().nullable().default(null) }),
  death: z.object({ agent, cause: z.string() }),
  'gm.assist': z.object({ text: z.string().min(1), milestone: z.string().nullable().default(null) }),
  'run.start': z.object({
    runId: z.string().min(1),
    scenario: z.string().min(1),
    /** Not `kind`: the event's own kind would overwrite it in the log. */
    scenarioKind: z.enum(['milestone', 'task', 'skill']),
    variant: z.string().min(1),
    seed: z.number().int().nullable(),
    /** World template the run starts in (the `--world` choice or the scenario's own); older logs have none. */
    world: z.string().min(1).nullable().default(null),
  }),
  'run.end': z.object({ runId: z.string().min(1), status: z.enum(RUN_STATUSES), reason: z.string() }),
} as const satisfies Partial<Record<EventKind, z.ZodType>>

/** Checks the payload of a structured event kind; other kinds pass unchanged. */
export function checkEventPayload(
  kind: EventKind,
  data: EventData,
): { ok: true } | { ok: false; error: string } {
  const schema = (EVENT_PAYLOADS as Partial<Record<EventKind, z.ZodType>>)[kind]
  if (!schema) return { ok: true }
  const parsed = schema.safeParse(data)
  return parsed.success ? { ok: true } : { ok: false, error: z.prettifyError(parsed.error) }
}
