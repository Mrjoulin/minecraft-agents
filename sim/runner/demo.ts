// Assisted demo runs (colleagues watch in spectator mode): the world rules, the server properties and the host
// the agents connect to. The world rules are a Game Master assist, so the run is logged as assisted.
import type { ServerConsole } from '../../src/gm/index.js'
import type { RecordEvent } from '../../src/contracts/index.js'
import { runCommands, type StepResult } from './setup.js'
import type { DemoSettings } from './types.js'

const LOOPBACK = '127.0.0.1'
/** Operators may teleport and change game mode, but not stop the server or hand out operator rights. */
const WATCHER_OP_LEVEL = 2
const WILDCARD_HOSTS: readonly string[] = ['0.0.0.0', '::', '[::]']

/** Sent after the scenario's own setup. mobGriefing is left alone: piglin bartering needs it. */
export const DEMO_WORLD_RULES: readonly string[] = Object.freeze([
  'difficulty easy',
  'gamerule keepInventory true',
  'gamerule doDaylightCycle false',
  'time set 6000',
  'gamerule doImmediateRespawn true',
  'gamerule doInsomnia false',
])

const DEMO_ASSIST_TEXT =
  'demo world rules: easy difficulty, keepInventory, fixed daytime, immediate respawn, no phantoms'

/** Server properties of a demo run; empty without demo settings. */
export function demoProperties(demo: DemoSettings | undefined): {
  readonly serverIp?: string | null
  readonly viewDistance?: number | null
  readonly opPermissionLevel?: number
} {
  if (!demo) return {}
  const ops = (demo.operators?.length ?? 0) > 0 ? { opPermissionLevel: WATCHER_OP_LEVEL } : {}
  return { serverIp: demo.publicHost, viewDistance: demo.viewDistance, ...ops }
}

/** Where bots and RCON connect: the server only answers on its `server-ip`; a wildcard is reached by loopback. */
export function connectHost(demo: DemoSettings | undefined): string {
  const host = demo?.publicHost
  return host && !WILDCARD_HOSTS.includes(host) ? host : LOOPBACK
}

/** Applies the demo world rules and records the one `gm.assist` that marks the run as assisted. */
export async function applyDemoRules(
  demo: DemoSettings | undefined,
  console_: ServerConsole,
  record: RecordEvent,
  signal: AbortSignal,
): Promise<StepResult> {
  if (!demo?.worldRules) return { ok: true }
  const applied = await runCommands(console_, DEMO_WORLD_RULES, signal)
  if (applied.ok) record('gm.assist', { text: DEMO_ASSIST_TEXT })
  return applied
}
