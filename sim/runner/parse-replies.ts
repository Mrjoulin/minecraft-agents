// Turns the server's text replies into numbers. Replies come from the server over RCON, so every
// parser accepts anything and falls back to a neutral value instead of throwing.

const CLEAR_FOUND = /Found (\d+) matching item/
const SCORE_VALUE = /has (-?\d+)/
const GAME_TIME = /The time is (\d+)/
const COMMAND_ERRORS = /Unknown or incomplete command|Incorrect argument for command|<--\[HERE\]/

/** `clear <player> <item> 0` reports the matching count without removing anything; no match means 0. */
export function parseClearCount(reply: string): number {
  const match = CLEAR_FOUND.exec(reply)
  return match?.[1] ? Number(match[1]) : 0
}

/** `scoreboard players get <player> <objective>`; a player without a score reads as 0. */
export function parseScore(reply: string): number {
  const match = SCORE_VALUE.exec(reply)
  return match?.[1] ? Number(match[1]) : 0
}

/** `time query gametime`; null when the reply is not a time. */
export function parseGameTime(reply: string): number | null {
  const match = GAME_TIME.exec(reply)
  return match?.[1] ? Number(match[1]) : null
}

/** True when the server rejected the command's syntax (a typo in a scenario or kit, not a game outcome). */
export function isCommandSyntaxError(reply: string): boolean {
  return COMMAND_ERRORS.test(reply)
}

const ITEM_ID = /id: "minecraft:([a-z0-9_]+)"/
const ITEM_COUNT = /count: (\d+)/

/** Drops everything nested deeper than the first level of braces, e.g. an item's `components`. */
function stripNested(compound: string): string {
  let depth = 0
  let out = ''
  for (const ch of compound) {
    if (ch === '{') depth += 1
    if (depth <= 1) out += ch
    if (ch === '}') depth -= 1
  }
  return out
}

/** Top-level `{...}` entries of an NBT list such as `[{count: 4, id: "minecraft:oak_log"}, ...]`. */
function listCompounds(list: string): string[] {
  const compounds: string[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '{') {
      if (depth === 0) start = i
      depth += 1
    } else if (list[i] === '}') {
      depth -= 1
      if (depth === 0 && start >= 0) compounds.push(list.slice(start, i + 1))
    }
  }
  return compounds
}

/** `data get entity <player> Inventory` into item name to total count; anything unreadable gives {}. */
export function parseInventory(reply: string): Record<string, number> {
  const open = reply.indexOf('[')
  if (open < 0) return {}
  const counts: Record<string, number> = {}
  for (const compound of listCompounds(reply.slice(open))) {
    const flat = stripNested(compound)
    const id = ITEM_ID.exec(flat)?.[1]
    const count = Number(ITEM_COUNT.exec(flat)?.[1] ?? 1)
    if (id) counts[id] = (counts[id] ?? 0) + count
  }
  return counts
}
