// Setup commands shared by scenarios. Every scenario states its difficulty and game rules explicitly: the
// test world is Peaceful, which switches off blazes, endermen, bartering and explosion damage.
export const TEAM_NAMES = Object.freeze(['Commander', 'Bram', 'Lina', 'Odo', 'Tilda', 'Fenn'])

const TIME_OF_DAY = Object.freeze({ day: 1000, noon: 6000, dusk: 12500, midnight: 18000 })

export interface WorldRules {
  /** Natural mob spawning; off for scenarios that summon exactly the mobs they test. */
  readonly mobs: boolean
  /** Whether time moves on; off keeps the scenario at `time`. */
  readonly daylightCycle: boolean
  readonly time: keyof typeof TIME_OF_DAY
  readonly weather?: 'clear'
}

/** Default rules of a team run: the game as a player gets it, starting in the morning. */
export const NATURAL_WORLD: WorldRules = Object.freeze({ mobs: true, daylightCycle: true, time: 'day' })

/** Commands that fix difficulty, game mode, rules, weather and time of day. */
export function worldRules(rules: WorldRules): string[] {
  return [
    'difficulty normal',
    'gamemode survival @a[gamemode=!spectator]',
    `gamerule doMobSpawning ${rules.mobs}`,
    `gamerule doDaylightCycle ${rules.daylightCycle}`,
    'gamerule doWeatherCycle false',
    'gamerule keepInventory false',
    'weather clear',
    `time set ${TIME_OF_DAY[rules.time]}`,
  ]
}

export interface SummonSpec {
  /** Entity id without namespace, e.g. `zombie`. */
  readonly entity: string
  readonly count: number
  /** Blocks east of the agent, so the mobs stand in a row in front of it. */
  readonly distance: number
  /** Extra NBT without braces, e.g. `NoAI:1b`. The tag `e1-target` is always added. */
  readonly nbt?: string
}

export const TARGET_TAG = 'e1-target'

/** Summons `count` mobs of one kind in a row at `distance` blocks east of `agent`, tagged `e1-target`. */
export function summonRow(agent: string, spec: SummonSpec): string[] {
  const extra = spec.nbt ? `,${spec.nbt}` : ''
  return Array.from(
    { length: spec.count },
    (_, i) =>
      `execute at ${agent} run summon minecraft:${spec.entity} ~${spec.distance} ~ ~${i * 2} {Tags:["${TARGET_TAG}"],PersistenceRequired:1b${extra}}`,
  )
}

/** Fills a box of `block`, with corners given relative to the agent. */
export function fillNear(agent: string, from: string, to: string, block: string): string {
  return `execute at ${agent} run fill ${from} ${to} minecraft:${block}`
}

const DEFAULT_TEAM_SIZE = 4

export interface TeamStart {
  synthetic: { agents: { name: string; at: string; kit: string | null }[] }
}

/** A synthetic start with `size` team members (commander first) at one place with one kit. */
export function syntheticTeam(at: string, kit: string | null, size = DEFAULT_TEAM_SIZE): TeamStart {
  return { synthetic: { agents: TEAM_NAMES.slice(0, size).map((name) => ({ name, at, kit })) } }
}

/** What the finished M0 leaves behind: a crafting table, a furnace and a chest next to the commander. */
export function campFixtures(agent = 'Commander'): string[] {
  return [
    `execute at ${agent} run setblock ~2 ~ ~ minecraft:crafting_table`,
    `execute at ${agent} run setblock ~2 ~ ~2 minecraft:furnace`,
    `execute at ${agent} run setblock ~2 ~ ~-2 minecraft:chest`,
  ]
}

/** Armour stands as static targets, one per distance, `rows` rows wide, east of `agent`. */
export function standsAt(agent: string, distances: readonly number[], rows = 1): string[] {
  return distances.flatMap((distance) =>
    Array.from(
      { length: rows },
      (_, row) =>
        `execute at ${agent} run summon minecraft:armor_stand ~${distance} ~ ~${row * 3} {Tags:["${TARGET_TAG}"]}`,
    ),
  )
}
