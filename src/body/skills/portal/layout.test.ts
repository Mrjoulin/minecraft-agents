import { describe, expect, it } from 'vitest'
import {
  buildSteps,
  cellAt,
  clearCells,
  FRAME_OBSIDIAN,
  frameCells,
  ignitionBlock,
  interiorCells,
  pitCells,
  samePosition,
  scaffoldCell,
  standCell,
  type PortalSite,
} from './layout.js'

const SITES: readonly PortalSite[] = [
  { origin: { x: 10, y: 64, z: 20 }, axis: 'x', side: 1 },
  { origin: { x: 10, y: 64, z: 20 }, axis: 'x', side: -1 },
  { origin: { x: -3, y: 70, z: 5 }, axis: 'z', side: 1 },
  { origin: { x: -3, y: 70, z: 5 }, axis: 'z', side: -1 },
]

const key = (p: { x: number; y: number; z: number }) => `${p.x},${p.y},${p.z}`

describe.each(SITES)('portal layout %j', (site) => {
  it('has ten distinct frame blocks around a 2 x 3 opening', () => {
    const frame = frameCells(site)
    expect(frame).toHaveLength(FRAME_OBSIDIAN)
    expect(new Set(frame.map(key)).size).toBe(FRAME_OBSIDIAN)
    const interior = interiorCells(site)
    expect(interior).toHaveLength(6)
    expect(interior.some((cell) => frame.some((f) => samePosition(f, cell)))).toBe(false)
  })

  it('spans four blocks across and five up', () => {
    const cells = [...frameCells(site), ...interiorCells(site)]
    const ys = cells.map((c) => c.y)
    expect(Math.max(...ys) - Math.min(...ys) + 1).toBe(5)
    const across = site.axis === 'x' ? cells.map((c) => c.x) : cells.map((c) => c.z)
    expect(Math.max(...across) - Math.min(...across) + 1).toBe(4)
    const depth = site.axis === 'x' ? cells.map((c) => c.z) : cells.map((c) => c.x)
    expect(new Set(depth).size).toBe(1)
  })

  it('places every block against a block that already exists, and uses exactly ten obsidian', () => {
    const ground = new Set<string>([
      ...[0, 1, 2, 3].map((i) => key(cellAt(site, i, 0))),
      ...[1, 2].map((i) => key(cellAt(site, i, -1))),
    ])
    const steps = buildSteps(site)
    expect(steps.filter((s) => s.material === 'obsidian')).toHaveLength(FRAME_OBSIDIAN)
    const solid = new Set(ground)
    for (const pit of pitCells(site)) solid.add(key(pit))
    for (const step of steps) {
      expect(solid.has(key(step.reference)), `reference of ${key(step.target)}`).toBe(true)
      expect(key(step.target)).toBe(
        key({
          x: step.reference.x + step.face.x,
          y: step.reference.y + step.face.y,
          z: step.reference.z + step.face.z,
        }),
      )
      solid.add(key(step.target))
    }
  })

  it('builds the frame exactly from the obsidian steps', () => {
    const placed = buildSteps(site)
      .filter((s) => s.material === 'obsidian')
      .map((s) => key(s.target))
    expect(new Set(placed)).toEqual(new Set(frameCells(site).map(key)))
  })

  it('keeps the scaffold inside the opening and lights above the first bottom block', () => {
    expect(interiorCells(site).some((c) => samePosition(c, scaffoldCell(site)))).toBe(true)
    expect(ignitionBlock(site).y).toBe(site.origin.y)
  })

  it('stands in front of the frame, outside its plane, with free space to the opening', () => {
    const stand = standCell(site)
    expect(frameCells(site).some((c) => samePosition(c, stand))).toBe(false)
    expect(clearCells(site).some((c) => samePosition(c, stand))).toBe(true)
    expect(stand.y).toBe(site.origin.y + 1)
  })
})
