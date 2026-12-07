// Arguments for skill calls that name something in the world. The real skills take entity ids and block
// positions (`fight { id }`, `go_to { position }`, ...); a scenario only knows names and coordinates, so
// it reads the id or the height from the agent's own body at the moment of the call.
import type { Body } from '../../src/contracts/index.js'
import type { Clock, Position } from '../../src/runtime/index.js'

/** Height used when the body has no position yet (the test areas are flat; this is only a fallback). */
const FALLBACK_Y = 64

/** The id of the nearest visible entity with one of the names, or null when the agent sees none. */
export function nearestEntityId(body: Body, names: readonly string[], maxDistance: number): number | null {
  return body.nearestEntity(names, maxDistance)?.id ?? null
}

/** How often `waitForEntityId` looks again, and how long it waits at most. */
const ENTITY_POLL_MS = 250
const ENTITY_WAIT_MS = 10_000

export interface WaitForEntityOptions {
  readonly clock: Clock
  readonly signal: AbortSignal
  readonly timeoutMs?: number
}

/**
 * Like `nearestEntityId`, but waits for the entity to show up. A scenario summons its mobs over RCON just
 * before `act` starts, and the server's spawn packets reach the bot a moment later; asking once would
 * sometimes find nothing. Returns null when nothing appears in time or the run is aborted.
 */
export async function waitForEntityId(
  body: Body,
  names: readonly string[],
  maxDistance: number,
  { clock, signal, timeoutMs = ENTITY_WAIT_MS }: WaitForEntityOptions,
): Promise<number | null> {
  const deadline = clock.now() + timeoutMs
  for (;;) {
    const id = nearestEntityId(body, names, maxDistance)
    if (id !== null || signal.aborted || clock.now() >= deadline) return id
    await clock.sleep(ENTITY_POLL_MS)
  }
}

/** A position at horizontal `at`, at the height the agent stands now (the real `go_to` needs `y`). */
export function positionAtOwnLevel(body: Body, at: { readonly x: number; readonly z: number }): Position {
  return { x: at.x, y: body.position()?.y ?? FALLBACK_Y, z: at.z }
}

/** The position `dx, dy, dz` blocks from where the agent stands, or null when it has no position. */
export function positionBeside(body: Body, dx: number, dy: number, dz: number): Position | null {
  const here = body.position()
  return here ? { x: here.x + dx, y: here.y + dy, z: here.z + dz } : null
}
