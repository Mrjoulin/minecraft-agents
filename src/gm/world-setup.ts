import type { Camp, RecordEvent } from '../contracts/index.js'
import type { Clock } from '../runtime/index.js'
import type { ServerConsole } from './server-console.js'

const COMMAND_GAP_MS = 150
// Oak grove planted around camp each session (dx, dz from the campfire) so every run has the same wood supply.
const TREE_SPOTS: readonly (readonly [number, number])[] = Object.freeze([
  [-4, -13],
  [5, -18],
  [-6, -22],
  [3, -25],
  [4, 13],
  [-5, 18],
  [6, 22],
  [-3, 25],
  [14, 1],
  [18, 5],
  [22, -6],
  [25, 3],
  [-13, 4],
  [-18, -5],
  [-22, 6],
  [-25, -3],
])
const PASTURES: readonly (readonly [number, number, string])[] = Object.freeze([
  [14, 3, 'pig'],
  [15, -2, 'sheep'],
  [-15, 2, 'pig'],
  [-14, -3, 'cow'],
  [2, -16, 'sheep'],
  [-3, -15, 'pig'],
  [3, 15, 'cow'],
  [-2, 16, 'pig'],
])

export interface WorldDeps {
  readonly console: ServerConsole
  readonly record: RecordEvent
  readonly clock: Clock
}

export interface TeamSetup {
  readonly camp: Camp
  readonly workers: readonly string[]
  readonly commander: string
}

function terrainCommands({ pad, fire, hut, chest }: Camp): string[] {
  return [
    // Flat 11x11 camp pad so chest and campfire stand on solid ground.
    `fill ${pad.x - 5} ${pad.y - 2} ${pad.z - 5} ${pad.x + 5} ${pad.y - 1} ${pad.z + 5} grass_block`,
    `fill ${pad.x - 5} ${pad.y} ${pad.z - 5} ${pad.x + 5} ${pad.y + 3} ${pad.z + 5} air`,
    ...TREE_SPOTS.map(
      ([dx, dz]) =>
        `execute positioned ${fire.x + dx} 0 ${fire.z + dz} positioned over motion_blocking_no_leaves run place feature minecraft:oak`,
    ),
    // Flat, empty 9x9 building plot for the hut (after the trees, so no leaves hang into it).
    `fill ${hut.x - 4} ${hut.y - 2} ${hut.z - 4} ${hut.x + 4} ${hut.y - 1} ${hut.z + 4} grass_block`,
    `fill ${hut.x - 4} ${hut.y} ${hut.z - 4} ${hut.x + 4} ${hut.y + 6} ${hut.z + 4} air`,
    `setblock ${chest.x} ${chest.y} ${chest.z} air`,
    `setblock ${chest.x} ${chest.y} ${chest.z} chest`,
    `setblock ${fire.x} ${fire.y} ${fire.z} campfire`,
  ]
}

function teamCommands({ camp, workers, commander }: TeamSetup): string[] {
  const { fire } = camp
  return [
    `clear ${commander}`,
    `give ${commander} emerald 10`,
    `give ${commander} oak_log 4`, // reserved for the crafting table and the door
    ...workers.flatMap((w, i) => [
      `clear ${w}`,
      `give ${w} stone_axe 1`,
      `tp ${w} ${fire.x + 2 + i} ${fire.y} ${fire.z + 2}`,
    ]),
    `tp ${commander} ${fire.x - 2} ${fire.y} ${fire.z}`,
    // Grazing animals scattered around the tree areas.
    ...PASTURES.map(([dx, dz, kind]) => `summon ${kind} ${fire.x + dx} ${fire.y + 6} ${fire.z + dz}`),
  ]
}

/** Builds the demo camp, plants the grove, equips the team and spawns animals. */
export async function setupWorld(deps: WorldDeps, team: TeamSetup): Promise<void> {
  const commands = [
    'gamerule doDaylightCycle false',
    'gamerule doMobSpawning false',
    'gamerule sendCommandFeedback false',
    'gamerule announceAdvancements false',
    'weather clear',
    'time set 1000',
    ...terrainCommands(team.camp),
    ...teamCommands(team),
  ]
  for (const command of commands) {
    deps.console.run(command)
    await deps.clock.sleep(COMMAND_GAP_MS)
  }
  deps.record('gm', {
    text: 'World ready: camp chest + campfire placed, workers given stone axes, commander given 10 emeralds.',
  })
}
