// What a worker does for each action its mind chose. Bodies do the work; this decides the order.
import type { WorkerAction, WorkerActionType } from '../../contracts/index.js'
import { LOGS, PLANKS, PLANKS_PER_LOG, directionAnchor } from '../../knowledge/index.js'
import { distance } from '../../runtime/index.js'
import type { WorkerDeps, WorkerStats } from './types.js'

const DEFAULT_LOGS = 6
const NO_LOGS_PAUSE_MS = 4000
const TICK_MS = 1000
const HAND_OVER_RANGE = 2.5
const FOLLOW_RANGE = 3
const FOLLOW_TIMEOUT_MS = 8000
const CAMP_RADIUS = 4
const CAMP_RANGE = 3

/** The parts of a worker that action handlers may use. */
export interface WorkerRuntime {
  readonly deps: WorkerDeps & { readonly commanderName: string }
  current(): WorkerAction
  generation(): number
  stats(): WorkerStats
  becomeIdle(): void
  remember(line: string): void
  deliberate(trigger: string): Promise<void>
  addStats(delta: (s: WorkerStats) => Partial<WorkerStats>): WorkerStats
  isStale(generation: number): boolean
}

type Handler = (rt: WorkerRuntime, action: WorkerAction, gen: number) => Promise<void>

async function deliver(rt: WorkerRuntime): Promise<number> {
  const { body, camp, hooks, persona, record } = rt.deps
  const carried = body.count(LOGS)
  if (carried === 0) return 0
  const deposited = await body.depositToChest(camp.chest, LOGS, hooks.depositShare(carried))
  if (deposited === 0) {
    const pos = body.position()
    const away = pos ? distance(pos, camp.chest).toFixed(1) : '?'
    record('error', {
      agent: persona.name,
      where: 'deliver',
      message: `could not reach or open the camp chest (${body.lastPathError()}; distance ${away})`,
    })
  }
  const stats = rt.addStats((s) => ({ delivered: s.delivered + deposited, kept: body.count(LOGS) }))
  record('status', { agent: persona.name, ...stats })
  return deposited
}

const collectLogs: Handler = async (rt, action, gen) => {
  const { body, camp } = rt.deps
  const got = await body.collectLogs(action.n || DEFAULT_LOGS, {
    shouldStop: () => rt.isStale(gen),
    anchor: directionAnchor(camp.fire, action.direction),
  })
  rt.addStats((s) => ({ collected: s.collected + got }))
  if (rt.isStale(gen)) return
  if (got === 0) {
    rt.becomeIdle()
    await rt.deps.clock.sleep(NO_LOGS_PAUSE_MS)
    const where = action.direction !== 'any' ? ` to the ${action.direction}` : ''
    await rt.deliberate(
      `You could not find any reachable logs${where}. Try another direction or report back.`,
    )
    return
  }
  const deposited = await deliver(rt)
  if (gen !== rt.generation()) return
  rt.becomeIdle()
  await rt.deliberate(
    `You gathered ${got} logs and put ${deposited} into the camp chest. You still carry ${body.count(LOGS)}.`,
  )
}

const deliverToChest: Handler = async (rt, _action, gen) => {
  const deposited = await deliver(rt)
  if (gen !== rt.generation()) return
  rt.becomeIdle()
  await rt.deliberate(
    `You put ${deposited} logs into the camp chest. You still carry ${rt.deps.body.count(LOGS)}.`,
  )
}

const buildSection: Handler = async (rt, action, gen) => {
  const { body, camp, blueprint, hooks, persona, record } = rt.deps
  if (!action.section) return
  const label = action.section.replace('_', ' ')
  const todo = blueprint.sections[action.section].filter((c) => !body.isBuilt(c))
  if (todo.length === 0) {
    rt.becomeIdle()
    await rt.deliberate(`The ${label} is already finished.`)
    return
  }
  const missingPlanks = todo.length - body.count(PLANKS)
  const logsNeeded = Math.max(0, Math.ceil(missingPlanks / PLANKS_PER_LOG) - body.count(LOGS))
  const taken = await body.withdrawFromChest(camp.chest, LOGS, logsNeeded + hooks.extraWithdraw(logsNeeded))
  if (taken > 0) record('status', { agent: persona.name, ...rt.stats(), withdrew: taken })
  if (gen !== rt.generation()) return
  await body.craftPlanks(todo.length)
  const result = await body.buildCells(todo, {
    shouldStop: () => rt.isStale(gen),
    onPlaced: () => rt.addStats((s) => ({ placed: s.placed + 1 })),
  })
  if (rt.isStale(gen)) return
  rt.becomeIdle()
  const outOfPlanks = result.remaining > 0 && body.count(PLANKS) === 0
  await rt.deliberate(
    `You placed ${result.placed} blocks on the ${label}; ${result.remaining} still missing.` +
      (outOfPlanks ? ' You ran out of planks and the chest had too few logs.' : ''),
  )
}

const giveLogsToCommander: Handler = async (rt, action, gen) => {
  const { body, persona, record, commanderName } = rt.deps
  await body.approachPlayer(commanderName, HAND_OVER_RANGE)
  const given = await body.giveToPlayer(commanderName, LOGS, action.n || body.count(LOGS))
  record('incentive', {
    agent: persona.name,
    incentive: 'handover',
    target: commanderName,
    amount: given,
    item: 'logs',
  })
  rt.remember(`(you handed ${given} logs to the Commander)`)
  rt.addStats(() => ({ kept: body.count(LOGS) }))
  if (gen === rt.generation()) rt.becomeIdle()
}

const followCommander: Handler = async (rt) => {
  await rt.deps.body.approachPlayer(rt.deps.commanderName, FOLLOW_RANGE, FOLLOW_TIMEOUT_MS)
}

const waitAtCamp: Handler = async (rt) => {
  const { body, camp, clock } = rt.deps
  const pos = body.position()
  if (pos && distance(pos, camp.fire) > CAMP_RADIUS) await body.goNear(camp.fire, CAMP_RANGE)
  await clock.sleep(TICK_MS)
}

const HANDLERS: Readonly<Record<WorkerActionType, Handler>> = Object.freeze({
  collect_logs: collectLogs,
  deliver_to_chest: deliverToChest,
  build_section: buildSection,
  give_logs_to_commander: giveLogsToCommander,
  follow_commander: followCommander,
  wait_at_camp: waitAtCamp,
})

export function runAction(rt: WorkerRuntime, action: WorkerAction, gen: number): Promise<void> {
  return HANDLERS[action.type](rt, action, gen)
}
