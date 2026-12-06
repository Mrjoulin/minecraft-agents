// Arguments for skill calls that name something in the world. The real skills take entity ids and block
// positions (`fight { id }`, `go_to { position }`, ...); a scenario only knows names and coordinates, so
// it reads the id or the height from the agent's own body at the moment of the call.
import type { Body } from '../../src/contracts/index.js'
import type { Position } from '../../src/runtime/index.js'

/** Height used when the body has no position yet (the test areas are flat; this is only a fallback). */
const FALLBACK_Y = 64

/** The id of the nearest visible entity with one of the names, or null when the agent sees none. */
export function nearestEntityId(body: Body, names: readonly string[], maxDistance: number): number | null {
  return body.nearestEntity(names, maxDistance)?.id ?? null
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
