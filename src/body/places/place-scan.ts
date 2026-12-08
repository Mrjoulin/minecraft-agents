// Fills a body's place table from what its bot sees: where it joined, and every chest, crafting table,
// furnace and portal within sight radius that it has a line of sight to. Runs on a timer while the bot is
// connected. Only what the bot's own client shows is used (rule 4 in AGENTS.md).
import type { Bot } from 'mineflayer'
import { dimensionOf, spotOf } from './dimension.js'
import type { PlaceBook } from './place-book.js'
import type { SightedKind } from './place-table.js'

const SCAN_INTERVAL_MS = 3000
const MAX_BLOCKS_PER_SCAN = 24

/** Which block makes which kind of place. */
const BLOCK_KINDS: Readonly<Record<string, SightedKind>> = {
  chest: 'chest',
  crafting_table: 'crafting-table',
  furnace: 'furnace',
  nether_portal: 'nether-portal',
  end_portal: 'end-portal',
}

function sightedIds(bot: Bot): ReadonlyMap<number, SightedKind> {
  const ids = new Map<number, SightedKind>()
  for (const [name, kind] of Object.entries(BLOCK_KINDS)) {
    const block = bot.registry.blocksByName[name] as { id: number } | undefined
    if (block) ids.set(block.id, kind)
  }
  return ids
}

/** One look around: notes every known block kind within `sightBlocks` that the bot can see. */
export function scanSurroundings(bot: Bot, book: PlaceBook, sightBlocks: number): void {
  const ids = sightedIds(bot)
  const dimension = dimensionOf(bot)
  const found = bot.findBlocks({
    matching: [...ids.keys()],
    maxDistance: sightBlocks,
    count: MAX_BLOCKS_PER_SCAN,
  })
  for (const point of found) {
    const block = bot.blockAt(point)
    const kind = block ? ids.get(block.type) : undefined
    if (!block || !kind || !bot.canSeeBlock(block)) continue
    book.noteSighting({ kind, x: point.x, y: point.y, z: point.z, dimension })
  }
}

/**
 * Notes the spawn point once the bot has joined, then scans on a timer until the bot's connection ends.
 * A failed scan (for example chunks not loaded yet) goes to `onIssue`; the next scan looks again.
 */
export function startPlaceScan(
  bot: Bot,
  book: PlaceBook,
  sightBlocks: number,
  onIssue: (err: unknown) => void,
): void {
  bot.once('spawn', () => {
    book.noteSpawn(spotOf(bot))
    const timer = setInterval(() => {
      try {
        scanSurroundings(bot, book, sightBlocks)
      } catch (err) {
        onIssue(err)
      }
    }, SCAN_INTERVAL_MS)
    timer.unref()
    bot.once('end', () => {
      clearInterval(timer)
    })
  })
}
