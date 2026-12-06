// Things a running scenario does besides measuring: the skill scenario's `act`, and saving checkpoints.
import { errorMessage, withTimeout } from '../../src/runtime/index.js'
import { checkpointId, captureCheckpoint } from './checkpoints.js'
import type { ActState } from './end-state.js'
import { fetchGameTicks, fetchInventories } from './game-state.js'
import { ticksToMinutes } from './evaluate.js'
import type { Handles, RunContext } from './run-context.js'
import { serverSpecOf } from './server-spec.js'
import { bindInvoker } from './skill-invoker.js'

export interface ActRunner {
  readonly state: () => ActState
  /** Aborts the act's signal and waits briefly for it to return. */
  readonly stop: () => Promise<void>
}

const NO_ACT: ActRunner = Object.freeze({
  state: (): ActState => ({ state: 'none' }),
  stop: () => Promise.resolve(),
})

/** Starts the skill scenario's `act` in the background; its outcome is read through `state()`. */
export function startAct(ctx: RunContext, handles: Handles): ActRunner {
  const { act } = ctx.loaded
  const server = handles.server
  if (!act || !server) return NO_ACT
  const abort = new AbortController()
  const onParent = () => {
    abort.abort()
  }
  ctx.signal.addEventListener('abort', onParent, { once: true })
  let state: ActState = { state: 'running' }
  const bodies = Object.fromEntries(handles.agents.map((a) => [a.name, a.body]))
  const runners = Object.fromEntries(handles.agents.map((a) => [a.name, a.skills]))
  const finished = act({
    names: handles.names,
    agents: bodies,
    rcon: server.console,
    clock: ctx.services.clock,
    record: ctx.log.record,
    signal: abort.signal,
    invokeSkill: bindInvoker(ctx.services.createSkillInvoker(runners), abort.signal),
  }).then(
    () => {
      state = { state: 'done', atMs: ctx.services.clock.now() }
    },
    (err: unknown) => {
      state = { state: 'threw', message: errorMessage(err) }
    },
  )
  return Object.freeze({
    state: () => state,
    stop: async () => {
      abort.abort()
      ctx.signal.removeEventListener('abort', onParent)
      try {
        await withTimeout(finished, ctx.limits.actStopMs, 'skill scenario stopping')
      } catch (err) {
        ctx.log.record('error', { where: 'act', message: errorMessage(err) })
      }
    },
  })
}

/** Saves a checkpoint of the running world; reports success or failure as events, never throws. */
export async function saveCheckpoint(
  ctx: RunContext,
  handles: Handles,
  milestone: string | null,
): Promise<void> {
  const server = handles.server
  if (!server) return
  handles.checkpointCount += 1
  try {
    const ticks = await fetchGameTicks(server.console)
    const captured = await captureCheckpoint({
      console: server.console,
      serverFolder: ctx.serverFolder,
      flavour: serverSpecOf(ctx.options).flavour,
      checkpointsDir: ctx.options.paths.checkpointsDir,
      id: checkpointId(ctx.runId, milestone, handles.checkpointCount),
      sourceRun: ctx.runId,
      milestone,
      gameMinutes: ticksToMinutes(ticks - handles.startTicks),
      createdAtMs: ctx.services.clock.now(),
      inventories: await fetchInventories(server.console, handles.names),
      store: ctx.services.agentState,
      cloneFolder: ctx.services.cloneFolder,
    })
    if (captured.ok) {
      handles.checkpoint = captured.checkpoint.id
      ctx.log.record('gm', { text: `checkpoint saved: ${captured.checkpoint.id}` })
      ctx.say(`checkpoint saved: ${captured.checkpoint.id}`)
    } else {
      ctx.log.record('error', { where: 'checkpoint', message: captured.message })
    }
  } catch (err) {
    ctx.log.record('error', { where: 'checkpoint', message: errorMessage(err) })
  }
}
