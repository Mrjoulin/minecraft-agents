// Bounded waiting for the world to change, with the skill's clock and abort signal.
import type { BodyContext } from '../../context.js'

const POLL_MS = 100

/** True as soon as `done()` holds; false when `ms` pass first. Throws the signal's reason on abort. */
export async function waitFor(
  ctx: Pick<BodyContext, 'clock'>,
  ms: number,
  done: () => boolean,
  signal: AbortSignal,
): Promise<boolean> {
  const started = ctx.clock.now()
  while (!done() && ctx.clock.now() - started < ms) {
    signal.throwIfAborted()
    await ctx.clock.sleep(POLL_MS)
  }
  return done()
}
