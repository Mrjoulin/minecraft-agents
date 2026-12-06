// Preparing a run's world: base rules, the deaths counter, and putting each agent at its place with its kit.
import type { Scenario } from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'
import type { Clock } from '../../src/runtime/index.js'
import { findKit, kitCommands, type KitItem } from '../kits.js'
import { isCommandSyntaxError } from './parse-replies.js'
import {
  forceloadCommand,
  resolvePlace,
  teleportCommand,
  type Place,
  type WorldManifest,
} from './world-manifest.js'

export const DEATHS_OBJECTIVE = 'deaths'

/** The test world is Peaceful, which switches off blazes, endermen, bartering and explosion damage. */
export const BASE_COMMANDS: readonly string[] = Object.freeze([
  'difficulty normal',
  `scoreboard objectives remove ${DEATHS_OBJECTIVE}`,
  `scoreboard objectives add ${DEATHS_OBJECTIVE} deathCount`,
])

const TELEPORT_ATTEMPTS = 20
const TELEPORT_RETRY_MS = 500
const NOT_READY_REPLY = /not loaded|No entity was found|No player was found/

export type StepResult = { readonly ok: true } | { readonly ok: false; readonly message: string }

export interface StartPlan {
  readonly name: string
  readonly place: Place
  readonly kit: readonly KitItem[]
}

export type StartPlans =
  | { readonly ok: true; readonly plans: readonly StartPlan[] }
  | { readonly ok: false; readonly message: string }

type SyntheticAgents = { readonly name: string; readonly at: string; readonly kit: string | null }[]

/** Resolves each synthetic agent's place and kit; the first unknown name is reported. */
export function planStarts(agents: SyntheticAgents, manifest: WorldManifest): StartPlans {
  const plans: StartPlan[] = []
  for (const agent of agents) {
    const place = resolvePlace(manifest, agent.at)
    if (!place.ok) return { ok: false, message: `${agent.name}: ${place.message}` }
    const kit = agent.kit === null ? { ok: true as const, items: [] } : findKit(agent.kit)
    if (!kit.ok) return { ok: false, message: `${agent.name}: ${kit.message}` }
    plans.push({ name: agent.name, place: place.place, kit: kit.items })
  }
  return { ok: true, plans }
}

/** Sends commands in order; stops at the first one the server rejects as malformed. */
export async function runCommands(
  console_: ServerConsole,
  commands: readonly string[],
  signal: AbortSignal,
): Promise<StepResult> {
  for (const command of commands) {
    if (signal.aborted) return { ok: false, message: 'cancelled during setup' }
    const reply = await console_.query(command)
    if (isCommandSyntaxError(reply)) {
      return { ok: false, message: `the server rejected "${command}": ${reply.slice(0, 160)}` }
    }
  }
  return { ok: true }
}

async function teleport(
  console_: ServerConsole,
  clock: Clock,
  { name, place }: StartPlan,
  signal: AbortSignal,
): Promise<StepResult> {
  const command = teleportCommand(name, place)
  for (let attempt = 0; attempt < TELEPORT_ATTEMPTS && !signal.aborted; attempt++) {
    const reply = await console_.query(command)
    if (!NOT_READY_REPLY.test(reply)) return { ok: true }
    await clock.sleep(TELEPORT_RETRY_MS)
  }
  return { ok: false, message: `could not teleport ${name} to its place (chunk never loaded?)` }
}

/** Puts one agent at its place (loading the chunk first) and replaces its inventory with its kit. */
export async function startAgent(
  console_: ServerConsole,
  clock: Clock,
  plan: StartPlan,
  signal: AbortSignal,
): Promise<StepResult> {
  const surface = plan.place.y === undefined
  if (surface) await console_.query(forceloadCommand(plan.place, 'add'))
  const moved = await teleport(console_, clock, plan, signal)
  if (surface) await console_.query(forceloadCommand(plan.place, 'remove'))
  if (!moved.ok) return moved
  return runCommands(console_, kitCommands(plan.name, plan.kit), signal)
}

/** Whether the scenario starts from a synthetic placement (as opposed to a checkpoint). */
export function syntheticAgents(scenario: Scenario): SyntheticAgents | null {
  return 'synthetic' in scenario.start ? scenario.start.synthetic.agents : null
}
