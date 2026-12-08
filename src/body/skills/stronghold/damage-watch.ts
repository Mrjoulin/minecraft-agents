// Records every big health loss during a long skill, with where it happened, so a death in a stronghold can be explained.
import type { BodyContext } from '../../context.js'

const NOTABLE_LOSS_HEALTH = 3

/** Starts logging health drops of 3 or more half-hearts as `body` events; call the result to stop. */
export function watchDamage(ctx: BodyContext, where: string): () => void {
  let last = ctx.bot.health
  const onHealth = () => {
    const lost = last - ctx.bot.health
    last = ctx.bot.health
    if (lost < NOTABLE_LOSS_HEALTH) return
    const at = ctx.bot.entity.position
    ctx.record('body', {
      where,
      lost,
      health: last,
      at: [at.x, at.y, at.z],
      onGround: ctx.bot.entity.onGround,
    })
  }
  ctx.bot.on('health', onHealth)
  return () => {
    ctx.bot.off('health', onHealth)
  }
}
