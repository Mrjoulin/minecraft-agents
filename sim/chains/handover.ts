// The Game Master hand-over between two stages of a demo run (E3): when the team did not reach a stage, the
// next stage starts from the end checkpoint of the failed one, but the team is moved to the next scenario's
// start place and given its kit first. Pure: it only builds the RCON commands (run as scenario setup, so
// before any agent acts) and a description for the `gm.assist` log. Game Master tooling; it never reaches an
// agent, and a run that uses it is assisted and never counts as success.
import type { Scenario } from '../../src/contracts/index.js'
import { findKit, kitCommands } from '../kits.js'
import {
  forceloadCommand,
  resolvePlace,
  teleportCommand,
  type Place,
  type WorldManifest,
} from '../runner/index.js'

/** The platform the game builds where the End portal sends a player: 5x5 obsidian, air above it. */
const END_PLATFORM = Object.freeze({ x: 100, y: 48, z: 0, radius: 2, headroom: 3 })
const END_DIMENSION = 'the_end'

interface Handover {
  /** Commands to run before the agents act, in order. */
  readonly commands: readonly string[]
  /** One line for the `gm.assist` log: who was moved where and what they were given. */
  readonly summary: string
}

export type HandoverResult =
  { readonly ok: true; readonly handover: Handover } | { readonly ok: false; readonly message: string }

/**
 * Places the vanilla End platform. `positioned over` loads a chunk the moment it is evaluated, so both
 * chunks the platform covers are in memory before `fill` runs (a `fill` into an unloaded chunk does nothing).
 */
export function endPlatformCommands(): readonly string[] {
  const { x, y, z, radius, headroom } = END_PLATFORM
  const loaded = (px: number, pz: number): string =>
    `positioned ${px} 0 ${pz} positioned over motion_blocking`
  const inEnd = `execute in minecraft:${END_DIMENSION} ${loaded(x - radius, z - radius)} ${loaded(x + radius, z + radius)} run`
  const box = (y1: number, y2: number, block: string): string =>
    `${inEnd} fill ${x - radius} ${y1} ${z - radius} ${x + radius} ${y2} ${z + radius} minecraft:${block}`
  return [box(y, y, 'obsidian'), box(y + 1, y + headroom, 'air')]
}

function placeCommands(name: string, place: Place): string[] {
  const surface = place.y === undefined
  return [
    ...(surface ? [forceloadCommand(place, 'add')] : []),
    teleportCommand(name, place),
    ...(surface ? [forceloadCommand(place, 'remove')] : []),
  ]
}

/** What the scenario's own synthetic start would do for its team: place each agent and give it its kit. */
export function assistedHandover(scenario: Scenario, manifest: WorldManifest): HandoverResult {
  if (!('synthetic' in scenario.start))
    return { ok: false, message: `${scenario.id} has no synthetic start to hand the team over to` }
  const { agents } = scenario.start.synthetic
  const commands: string[] = []
  const wherever = new Set<string>()
  const kits = new Set<string>()
  let platformPlaced = false
  for (const agent of agents) {
    const place = resolvePlace(manifest, agent.at)
    if (!place.ok) return { ok: false, message: `${agent.name}: ${place.message}` }
    const kit = agent.kit === null ? { ok: true as const, items: [] } : findKit(agent.kit)
    if (!kit.ok) return { ok: false, message: `${agent.name}: ${kit.message}` }
    if (place.place.dimension === END_DIMENSION && !platformPlaced) {
      commands.push(...endPlatformCommands())
      platformPlaced = true
    }
    commands.push(...placeCommands(agent.name, place.place), ...kitCommands(agent.name, kit.items))
    wherever.add(`${agent.at} (${place.place.dimension})`)
    kits.add(agent.kit ?? 'no kit')
  }
  const names = agents.map((a) => a.name).join(', ')
  const summary = `teleported ${names} to ${[...wherever].join(', ')} and gave them kit ${[...kits].join(', ')}`
  return { ok: true, handover: { commands, summary } }
}
