/** A point in the world, in blocks. North is -z. */
export interface Position {
  readonly x: number
  readonly y: number
  readonly z: number
}

export function position(x: number, y: number, z: number): Position {
  return Object.freeze({ x, y, z })
}

export function distance(a: Position, b: Position): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

export function offset(p: Position, dx: number, dy: number, dz: number): Position {
  return position(p.x + dx, p.y + dy, p.z + dz)
}
