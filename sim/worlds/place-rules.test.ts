import { describe, expect, it } from 'vitest'
import {
  FOREST_MARGIN,
  FOREST_MIN_LOGS,
  FOREST_WINDOW,
  NETHER_LAVA_LEVEL_Y,
  columnsByDistance,
  horizontalDistance,
  isDry,
  isTestPassed,
  netherPoint,
  parseEntityPos,
  pickForestSpot,
  pickNetherFloor,
  type NetherCell,
  type SurfaceGrid,
  type SurfaceKind,
} from './place-rules.js'

describe('distances', () => {
  it('measures on the x/z plane and rounds', () => {
    expect(horizontalDistance({ x: 0, z: 0 }, { x: 3, z: 4 })).toBe(5)
    expect(horizontalDistance({ x: -10, z: 5 }, { x: 10, z: 5 })).toBe(20)
    expect(horizontalDistance({ x: 0, z: 0 }, { x: 1, z: 1 })).toBe(1)
  })

  it('maps an overworld point to the Nether column under a portal there, flooring negatives', () => {
    expect(netherPoint({ x: 80, z: -3 })).toEqual({ x: 10, z: -1 })
    expect(netherPoint({ x: 0, z: 0 })).toEqual({ x: 0, z: 0 })
  })
})

describe('columnsByDistance', () => {
  it('starts at the centre and lists grid points nearest first, inside the radius', () => {
    const columns = columnsByDistance({ x: 10, z: -4 }, 8, 4)
    expect(columns[0]).toEqual({ x: 10, z: -4 })
    const distances = columns.map((p) => Math.hypot(p.x - 10, p.z + 4))
    expect(distances).toEqual([...distances].sort((a, b) => a - b))
    expect(Math.max(...distances)).toBeLessThanOrEqual(8)
    expect(columns).toHaveLength(13)
    expect(columns).toContainEqual({ x: 18, z: -4 })
  })

  it('is just the centre when the radius is smaller than the step', () => {
    expect(columnsByDistance({ x: 0, z: 0 }, 3, 4)).toEqual([{ x: 0, z: 0 }])
  })
})

describe('RCON replies', () => {
  it('reads execute-if answers', () => {
    expect(isTestPassed('Test passed')).toBe(true)
    expect(isTestPassed('Test failed')).toBe(false)
    expect(isTestPassed('That position is not loaded')).toBe(false)
  })

  it('reads an entity position and floors it', () => {
    expect(parseEntityPos('Marker has the following entity data: [12.5d, 70.0d, -3.5d]')).toEqual({
      x: 12,
      y: 70,
      z: -4,
    })
    expect(parseEntityPos('No entity was found')).toBeNull()
  })
})

const cells = (pattern: string): NetherCell[] =>
  Array.from(pattern).map((c) => (c === '.' ? 'air' : c === 'L' ? 'lava' : 'solid'))

describe('pickNetherFloor', () => {
  const bottom = NETHER_LAVA_LEVEL_Y - 1

  it('stands on the lowest solid block that has three blocks of air above it', () => {
    // y30 #, y31 #, y32-34 air: feet at y32.
    expect(pickNetherFloor(cells('##....#...'), bottom)).toBe(bottom + 2)
    // y32 has only two blocks of air above it, so the first floor is the next one up.
    expect(pickNetherFloor(cells('##..#...'), bottom)).toBe(bottom + 5)
  })

  it('needs full headroom', () => {
    expect(pickNetherFloor(cells('####.#.#..'), bottom)).toBeNull()
  })

  it('never uses a lava or air block as the floor', () => {
    expect(pickNetherFloor(cells('###L...'), bottom)).toBeNull()
    expect(pickNetherFloor(cells('....'), bottom)).toBeNull()
  })

  it('skips spots below minFeetY to move on after a rejected one', () => {
    const column = cells('##...#...')
    expect(pickNetherFloor(column, bottom)).toBe(bottom + 2)
    expect(pickNetherFloor(column, bottom, bottom + 3)).toBe(bottom + 6)
  })

  it('keeps feet above the lava sea', () => {
    expect(pickNetherFloor(cells('#...'), NETHER_LAVA_LEVEL_Y - 3)).toBeNull()
    expect(pickNetherFloor(cells('#...'), NETHER_LAVA_LEVEL_Y)).toBe(NETHER_LAVA_LEVEL_Y + 1)
  })
})

function grid(size: number, kind: (col: number, row: number) => SurfaceKind): SurfaceGrid {
  const cellList: SurfaceKind[] = []
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) cellList.push(kind(col, row))
  return { originX: 100, originZ: 200, step: 2, size, cells: cellList }
}

describe('pickForestSpot', () => {
  const size = FOREST_WINDOW + 2 * FOREST_MARGIN + 6

  it('finds nothing without enough trunks', () => {
    expect(pickForestSpot(grid(size, () => 'other'))).toBeNull()
    expect(pickForestSpot(grid(size, (c, r) => (c === 3 && r === 3 ? 'log' : 'other')))).toBeNull()
  })

  it('picks the window with the most trunks and returns a free spot inside it', () => {
    const trunks = new Set(['10,10', '11,10', '12,11', '10,12', '13,13', '9,9'])
    const g = grid(size + 6, (c, r) => (trunks.has(`${c},${r}`) ? 'log' : 'other'))
    const spot = pickForestSpot(g)
    expect(spot?.logs).toBeGreaterThanOrEqual(FOREST_MIN_LOGS)
    const col = ((spot?.x ?? 0) - g.originX) / g.step
    const row = ((spot?.z ?? 0) - g.originZ) / g.step
    expect(trunks.has(`${col},${row}`)).toBe(false)
    expect(Math.abs(col - 11)).toBeLessThanOrEqual(FOREST_WINDOW)
  })

  it('rejects windows whose border touches water', () => {
    const small = grid(size, (c, r) => (c === 5 && r === 5 ? 'wet' : 'log'))
    expect(pickForestSpot(small)).toBeNull()
    const large = grid(40, (c, r) => (c === 5 && r === 5 ? 'wet' : (c + r) % 2 === 0 ? 'log' : 'other'))
    const spot = pickForestSpot(large)
    const col = ((spot?.x ?? 0) - large.originX) / large.step
    const row = ((spot?.z ?? 0) - large.originZ) / large.step
    expect(Math.max(Math.abs(col - 5), Math.abs(row - 5))).toBeGreaterThan(FOREST_MARGIN)
    expect(pickForestSpot(grid(FOREST_WINDOW, () => 'wet'))).toBeNull()
  })

  it('prefers the window nearest the centre when trunk counts tie', () => {
    const g = grid(24, (c, r) => ((c + r) % 4 === 0 ? 'log' : 'other'))
    const spot = pickForestSpot(g)
    expect(spot).not.toBeNull()
    const col = ((spot?.x ?? 0) - g.originX) / g.step
    const row = ((spot?.z ?? 0) - g.originZ) / g.step
    expect(Math.abs(col - 12)).toBeLessThan(FOREST_WINDOW)
    expect(Math.abs(row - 12)).toBeLessThan(FOREST_WINDOW)
  })
})

describe('isDry', () => {
  it('is false for any wet sample and for no samples', () => {
    expect(isDry(['other', 'log'])).toBe(true)
    expect(isDry(['other', 'wet'])).toBe(false)
    expect(isDry([])).toBe(false)
  })
})
