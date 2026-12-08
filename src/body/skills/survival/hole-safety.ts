// Safety while sealed in a dug-in hole or its tunnels. A mob on the surface above is no threat to an
// agent under a closed roof, so only terrain hazards and mobs at or just above the agent's own level
// count; a mob that finds a way in comes down to that level and is seen there.
import type { BodyContext } from '../../context.js'
import { observeTerrain, observeThreats } from './hazards.js'

/** A mob this far above the agent's feet or more stands on the ground over the roof. */
const ROOF_CLEARANCE_BLOCKS = 2

/** Why the agent should leave the hole or its tunnels, or null while it can stay. */
export function holeDanger(ctx: BodyContext): string | null {
  const { bot } = ctx
  if (bot.health <= 0) return 'the agent is dead'
  if (bot.game.dimension !== 'overworld') return `the agent is in ${bot.game.dimension}`
  const terrain = observeTerrain(bot)
  if (terrain) return `${terrain.kind} at ${JSON.stringify(terrain.from)}`
  const feet = bot.entity.position.y
  const mob = observeThreats(bot).find((threat) => threat.at.y < feet + ROOF_CLEARANCE_BLOCKS)
  return mob ? `${mob.name} ${mob.distance.toFixed(1)} blocks away at ${JSON.stringify(mob.at)}` : null
}
