import type { Bot } from 'mineflayer'
import { z } from 'zod'

const PHASES = [
  'circling',
  'strafing',
  'approaching',
  'landing',
  'takeoff',
  'breathing',
  'searching',
  'roaring',
  'charging',
  'dying',
  'hovering',
] as const
const PhaseIndexSchema = z
  .number()
  .int()
  .min(0)
  .max(PHASES.length - 1)
type DragonPhase = (typeof PHASES)[number]
const PERCHED_PHASES = new Set<DragonPhase>(['breathing', 'searching', 'roaring'])

/** Reads the phase the visible dragon advertised to the client, when available. */
export function readDragonPhase(bot: Pick<Bot, 'entities' | 'registry'>, id: number) {
  const dragon = bot.entities[id]
  if (!dragon?.isValid || dragon.name !== 'ender_dragon') return null
  const slot = bot.registry.entitiesByName.ender_dragon?.metadataKeys?.indexOf('phase') ?? -1
  if (slot < 0) return null
  const parsed = PhaseIndexSchema.safeParse(dragon.metadata[slot])
  const phase = parsed.success ? PHASES[parsed.data] : undefined
  return phase ? { phase, perched: PERCHED_PHASES.has(phase) } : null
}
