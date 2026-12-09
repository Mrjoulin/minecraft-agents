// The autonomous worker's senses (task A7), read from its Mineflayer body: health, food, where it is,
// counts of notable blocks within sight, and animals, hostile mobs and players nearby. Cheap on purpose:
// a few small block searches per decision. Facts only.
import type { NearbyThing, WorkerSenses, WorkerSnapshot } from '../../src/agents/index.js'
import type { BotBody } from '../../src/body/index.js'
import { distance } from '../../src/runtime/index.js'

/** How far the worker "sees" blocks and mobs, in blocks. */
const SIGHT_BLOCKS = 16
/** Block searches stop at this many hits, so a snapshot stays cheap. */
const MAX_HITS = 64
const MAX_LISTED = 5
const NAMESPACE = 'minecraft:'

/** Notable block groups: label shown to the worker, and the block names it counts. */
const BLOCK_GROUPS: readonly { readonly label: string; readonly names: RegExp }[] = [
  { label: 'logs', names: /_log$/ },
  { label: 'stone', names: /^(stone|cobblestone|deepslate|andesite|diorite|granite)$/ },
  { label: 'ores', names: /_ore$/ },
  { label: 'water', names: /^water$/ },
  { label: 'lava', names: /^lava$/ },
  { label: 'crafting_table', names: /^crafting_table$/ },
  { label: 'furnace', names: /^furnace$/ },
  { label: 'chest', names: /^chest$/ },
]

const nearestFirst = (a: NearbyThing, b: NearbyThing) => a.distance - b.distance

function dimensionName(handle: BotBody): string {
  // `game.dimension` is unset until the first login packet, although the typings say otherwise.
  const name = handle.bot.game.dimension as string | undefined
  if (!name) return 'overworld'
  return name.startsWith(NAMESPACE) ? name.slice(NAMESPACE.length) : name
}

function blockCounts(
  handle: BotBody,
  groups: readonly { readonly label: string; readonly ids: number[] }[],
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const { label, ids } of groups) {
    if (ids.length === 0) continue
    const found = handle.bot.findBlocks({ matching: ids, maxDistance: SIGHT_BLOCKS, count: MAX_HITS })
    if (found.length > 0) counts[label] = found.length
  }
  return counts
}

function mobsNear(handle: BotBody, kind: string): NearbyThing[] {
  const { bot } = handle
  const origin = handle.body.position()
  if (!origin) return []
  return Object.values(bot.entities)
    .filter((e) => e.isValid && e.name && e.type === kind && e !== bot.entity)
    .map((e) => ({ name: e.username ?? e.name ?? 'unknown', distance: distance(origin, e.position) }))
    .filter((t) => t.distance <= SIGHT_BLOCKS)
    .sort(nearestFirst)
    .slice(0, MAX_LISTED)
}

/** Creates the senses of one worker's body. */
export function createWorkerSenses(handle: BotBody): WorkerSenses {
  // The registry exists only after login, so the block ids are looked up on the first snapshot.
  let groups: { readonly label: string; readonly ids: number[] }[] | null = null
  const idsOf = () =>
    (groups ??= BLOCK_GROUPS.map(({ label, names }) => ({
      label,
      ids: handle.bot.registry.blocksArray.filter((b) => names.test(b.name)).map((b) => b.id),
    })))
  return Object.freeze({
    snapshot(): WorkerSnapshot {
      const { health, food } = handle.bot
      return {
        // Both are unset until the first health packet, although the typings say otherwise.
        health: Number.isFinite(health) ? health : null,
        food: Number.isFinite(food) ? food : null,
        position: handle.body.position(),
        dimension: dimensionName(handle),
        blocks: blockCounts(handle, idsOf()),
        animals: mobsNear(handle, 'animal'),
        hostiles: mobsNear(handle, 'hostile'),
        teammates: mobsNear(handle, 'player'),
      }
    },
  })
}
