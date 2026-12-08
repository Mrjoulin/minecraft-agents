// Turns the server's text replies into numbers. Replies come from the server over RCON, so every
// parser accepts anything and falls back to a neutral value instead of throwing.
import { parseItemList } from '../../src/gm/index.js'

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

/** `data get entity <player> Inventory` into item name to total count; anything unreadable gives {}. */
export function parseInventory(reply: string): Record<string, number> {
  return parseItemList(reply) ?? {}
}
