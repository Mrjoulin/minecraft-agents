// The Paper part of the lean test profile (docs/dragon/06-simulation-and-testing.md §6.4): small config
// files written into every run's server folder. Goal: Paper's speed with vanilla behaviour for the
// things our scenarios depend on (explosions, mob spawning and visibility, items, redstone, joins).
// Only keys that differ from Paper's defaults, or that are pinned so a Paper update cannot change a
// test, appear here. Key names are from docs.papermc.io (Paper 1.21.x configuration reference).
//
// Not verified against a running Paper yet (no jar was available): the first Paper start should be read
// for "invalid configuration" lines; the steps are in AGENTS.md. `_version` is left out on purpose so
// Paper treats the files as fresh and fills in its own defaults.
import fs from 'node:fs/promises'
import path from 'node:path'

const BLOCKS_PER_CHUNK = 16
/** Larger than any entity-type tracking range of vanilla; Spigot takes the smaller of the two. */
const TRACKING_RANGE_BLOCKS = 160
const CHUNK_WORKER_THREADS = 2
const VANILLA_ENTITY_COLLISIONS = 24
const ACTIVATION_KEYS = ['animals', 'monsters', 'raiders', 'misc', 'water', 'villagers', 'flying-monsters']
const TRACKING_KEYS = ['players', 'animals', 'monsters', 'misc', 'other']

export const PAPER_CONFIG_FILES = Object.freeze({
  global: path.join('config', 'paper-global.yml'),
  worldDefaults: path.join('config', 'paper-world-defaults.yml'),
  spigot: 'spigot.yml',
  bukkit: 'bukkit.yml',
})

export interface PaperProfile {
  /** `simulation-distance` of server.properties, in chunks; entities inside it must stay active. */
  readonly simulationDistance: number
}

const lines = (...rows: readonly string[]): string => rows.join('\n') + '\n'

function paperGlobal(): string {
  return lines(
    '# Written by the simulation runner (sim/runner/paper-config.ts) for every run.',
    'timings:',
    '  # Timings reports cost tick time and nobody reads them in a test run.',
    '  enabled: false',
    'chunk-system:',
    '  # Several servers share one machine in a batch; the default (cores / 2 each) would oversubscribe it.',
    `  worker-threads: ${CHUNK_WORKER_THREADS}`,
  )
}

function paperWorldDefaults(): string {
  return lines(
    '# Written by the simulation runner (sim/runner/paper-config.ts) for every run.',
    'collisions:',
    "  # Paper lowers this to 8; vanilla's cramming limit is 24. Fewer collisions change how mobs and bots shove.",
    `  max-entity-collisions: ${VANILLA_ENTITY_COLLISIONS}`,
    'entities:',
    '  spawning:',
    '    # Vanilla has one global mob cap; per-player caps spawn more mobs around a group of bots.',
    '    per-player-mob-spawns: false',
    'environment:',
    '  # Pinned to vanilla: the bed and crystal explosions the dragon scenarios rely on.',
    '  optimize-explosions: false',
    '  disable-explosion-knockback: false',
    'misc:',
    '  # Pinned to vanilla: Paper offers faster redstone engines that change timings.',
    '  redstone-implementation: VANILLA',
  )
}

function paperSpigot(simulationDistance: number): string {
  const reach = simulationDistance * BLOCKS_PER_CHUNK
  const activation = ACTIVATION_KEYS.map((key) => `      ${key}: ${reach}`)
  const tracking = TRACKING_KEYS.map((key) => `      ${key}: ${TRACKING_RANGE_BLOCKS}`)
  return lines(
    '# Written by the simulation runner (sim/runner/paper-config.ts) for every run.',
    'settings:',
    '  # A crashed test server must stay dead; the default restarts it through a script.',
    '  restart-on-crash: false',
    'world-settings:',
    '  default:',
    '    # Vanilla merging: items within half a block, XP orbs only by the game itself.',
    '    merge-radius:',
    '      item: 0.5',
    '      exp: -1',
    '    # Vanilla spawns mobs 8 chunks around a player.',
    '    mob-spawn-range: 8',
    '    nerf-spawner-mobs: false',
    '    # Vanilla simulates every entity inside the simulation distance; Spigot freezes far ones.',
    '    entity-activation-range:',
    ...activation,
    '      tick-inactive-villagers: true',
    '    # Bots see only the entities the server tracks for them; vanilla tracks the dragon and crystals from afar.',
    '    entity-tracking-range:',
    ...tracking,
  )
}

function paperBukkit(): string {
  return lines(
    '# Written by the simulation runner (sim/runner/paper-config.ts) for every run.',
    'settings:',
    '  # Four to six bots join from one address; Bukkit delays repeated joins unless this is off.',
    '  connection-throttle: -1',
  )
}

/** Relative path inside the server folder -> file text. Pure; `writePaperConfig` puts them on disk. */
export function paperConfigFiles(profile: PaperProfile): Readonly<Record<string, string>> {
  return Object.freeze({
    [PAPER_CONFIG_FILES.global]: paperGlobal(),
    [PAPER_CONFIG_FILES.worldDefaults]: paperWorldDefaults(),
    [PAPER_CONFIG_FILES.spigot]: paperSpigot(profile.simulationDistance),
    [PAPER_CONFIG_FILES.bukkit]: paperBukkit(),
  })
}

/** Writes the four files into `serverFolder` (creating `config/`). */
export async function writePaperConfig(serverFolder: string, profile: PaperProfile): Promise<void> {
  for (const [relative, text] of Object.entries(paperConfigFiles(profile))) {
    const file = path.join(serverFolder, relative)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, text)
  }
}
