// Pure blueprint for the demo's 5x5 hut: plank walls 3 high, door gap in the south wall, flat roof.
// `origin` is the hut centre at ground (feet) level. North is -z.
import { HUT_SECTIONS, type HutBlueprint, type HutProgress, type HutSection } from '../contracts/index.js'
import { offset, type Position } from '../runtime/index.js'

const HALF = 2
const WALL_HEIGHT = 3
const DOOR_HEIGHT = 2

type Cell = readonly [number, number]

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

function wall(origin: Position, cells: readonly Cell[]): Position[] {
  // Bottom-up so every block rests on the one below it.
  return range(0, WALL_HEIGHT - 1).flatMap((dy) => cells.map(([dx, dz]) => offset(origin, dx, dy, dz)))
}

function roof(origin: Position): Position[] {
  // Outer ring first (supported by the wall tops), then inwards.
  const ring = ([dx, dz]: Cell) => HALF - Math.max(Math.abs(dx), Math.abs(dz))
  return range(-HALF, HALF)
    .flatMap((dx) => range(-HALF, HALF).map((dz): Cell => [dx, dz]))
    .sort((a, b) => ring(a) - ring(b))
    .map(([dx, dz]) => offset(origin, dx, WALL_HEIGHT, dz))
}

export function createHutBlueprint(origin: Position): HutBlueprint {
  const isDoor = (p: Position) => p.x === origin.x && p.z === origin.z + HALF && p.y - origin.y < DOOR_HEIGHT
  const sections: Record<HutSection, readonly Position[]> = {
    north_wall: Object.freeze(
      wall(
        origin,
        range(-HALF, HALF).map((dx): Cell => [dx, -HALF]),
      ),
    ),
    south_wall: Object.freeze(
      wall(
        origin,
        range(-HALF, HALF).map((dx): Cell => [dx, HALF]),
      ).filter((p) => !isDoor(p)),
    ),
    east_wall: Object.freeze(
      wall(
        origin,
        range(-HALF + 1, HALF - 1).map((dz): Cell => [HALF, dz]),
      ),
    ),
    west_wall: Object.freeze(
      wall(
        origin,
        range(-HALF + 1, HALF - 1).map((dz): Cell => [-HALF, dz]),
      ),
    ),
    roof: Object.freeze(roof(origin)),
  }
  return Object.freeze({
    origin,
    sections: Object.freeze(sections),
    all: Object.freeze(HUT_SECTIONS.flatMap((s) => sections[s])),
    door: Object.freeze({ bottom: offset(origin, 0, 0, HALF), outside: offset(origin, 0, 0, HALF + 1) }),
  })
}

/** Pure: progress of each section given a predicate telling whether a position is built. */
export function hutProgress(blueprint: HutBlueprint, isBuilt: (p: Position) => boolean): HutProgress {
  const entries = HUT_SECTIONS.map((s) => {
    const cells = blueprint.sections[s]
    return [s, Object.freeze({ built: cells.filter(isBuilt).length, total: cells.length })] as const
  })
  return Object.freeze(Object.fromEntries(entries) as Record<HutSection, { built: number; total: number }>)
}

export function describeProgress(progress: HutProgress): string {
  return HUT_SECTIONS.map((s) => `${s.replace('_', ' ')} ${progress[s].built}/${progress[s].total}`).join(
    ', ',
  )
}

export function isHutComplete(progress: HutProgress): boolean {
  return HUT_SECTIONS.every((s) => progress[s].built === progress[s].total)
}
