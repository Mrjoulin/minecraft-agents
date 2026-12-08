// End portal frames: which are empty, the order to fill them in, and where the portal will open. Pure.
import { distance, type Position } from '../../../runtime/index.js'

const FRAMES_IN_PORTAL = 12

export interface PortalFrame {
  readonly position: Position
  readonly hasEye: boolean
}

export function emptyFrames(frames: readonly PortalFrame[]): readonly PortalFrame[] {
  return frames.filter((frame) => !frame.hasEye)
}

/** True when a ring of frames is complete and every one holds an eye. */
export function isRingFilled(frames: readonly PortalFrame[]): boolean {
  return frames.length >= FRAMES_IN_PORTAL && emptyFrames(frames).length === 0
}

/** The middle of the 5x5 ring, where the 3x3 portal opens (the mean of the frame positions). */
export function ringCentre(frames: readonly PortalFrame[]): Position | null {
  if (frames.length === 0) return null
  const sum = frames.reduce(
    (total, { position: p }) => ({ x: total.x + p.x, y: total.y + p.y, z: total.z + p.z }),
    { x: 0, y: 0, z: 0 },
  )
  const n = frames.length
  return { x: sum.x / n, y: sum.y / n, z: sum.z / n }
}

/** The empty frame to fill next: the nearest to `from`, so the bot walks round the ring once. */
export function nextFrame(frames: readonly PortalFrame[], from: Position): PortalFrame | null {
  const empty = emptyFrames(frames)
  const [nearest] = [...empty].sort((a, b) => distance(a.position, from) - distance(b.position, from))
  return nearest ?? null
}

/** The full order in which empty frames are filled when the bot ends each placement next to the frame it filled. */
export function fillOrder(frames: readonly PortalFrame[], from: Position): readonly PortalFrame[] {
  const order: PortalFrame[] = []
  let remaining = emptyFrames(frames)
  let here = from
  while (remaining.length > 0) {
    const next = nextFrame(remaining, here)
    if (!next) break
    order.push(next)
    here = next.position
    remaining = remaining.filter((frame) => frame !== next)
  }
  return order
}
