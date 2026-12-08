import { describe, expect, it } from 'vitest'
import type { Position } from '../../../runtime/index.js'
import { frameCells, groundCells, hazardBox, type PortalSite } from './layout.js'
import { findPortalSite, siteFits, type BlockProbe } from './site.js'

const GROUND_Y = 63

/** A flat grass world at GROUND_Y with some blocks overridden. */
function world(overrides: Readonly<Record<string, string>> = {}): BlockProbe {
  return (p: Position) => {
    const named = overrides[`${p.x},${p.y},${p.z}`]
    if (named) return named
    if (p.y > GROUND_Y) return 'air'
    return p.y === GROUND_Y ? 'grass_block' : 'dirt'
  }
}

const CENTER: Position = { x: 0, y: GROUND_Y + 1, z: 0 }

describe('findPortalSite', () => {
  it('finds a site on flat ground next to the builder', () => {
    const site = findPortalSite(world(), CENTER)
    expect(site).not.toBeNull()
    expect(site?.origin.y).toBe(GROUND_Y)
    expect(Math.hypot(site?.origin.x ?? 99, site?.origin.z ?? 99)).toBeLessThan(5)
  })

  it('fits the site it returns', () => {
    const probe = world()
    const site = findPortalSite(probe, CENTER)
    expect(site && siteFits(probe, site)).toBe(true)
  })

  it('prefers the nearest of two possible sites', () => {
    const probe = world()
    const near = findPortalSite(probe, CENTER)
    const far = findPortalSite(probe, { ...CENTER, x: 40 })
    expect(Math.abs((far?.origin.x ?? 0) - 40)).toBeLessThan(5)
    expect(near?.origin.x).toBeLessThan(10)
  })

  it('cuts through plants instead of avoiding them', () => {
    const probe: BlockProbe = (p) => (p.y === GROUND_Y + 1 ? 'short_grass' : world()(p))
    expect(findPortalSite(probe, CENTER)).not.toBeNull()
  })

  it('refuses ground next to water', () => {
    const wet: BlockProbe = (p) => (p.y === GROUND_Y + 1 && p.x >= 3 ? 'water' : world()(p))
    const site = findPortalSite(wet, CENTER, 3)
    expect(site === null || hazardBox(site).every((cell) => wet(cell) !== 'water')).toBe(true)
  })

  it('refuses a site over lava under the pit', () => {
    const lava: PortalSite = { origin: { x: 0, y: GROUND_Y, z: 0 }, axis: 'x', side: 1 }
    const below = groundCells(lava).find((c) => c.y === GROUND_Y - 1)
    const probe = world({ [`${below?.x},${below?.y},${below?.z}`]: 'lava' })
    expect(siteFits(probe, lava)).toBe(false)
  })

  it('refuses uneven ground', () => {
    const lava: PortalSite = { origin: { x: 0, y: GROUND_Y, z: 0 }, axis: 'x', side: 1 }
    const column = frameCells(lava).find((c) => c.y === GROUND_Y + 1)
    const probe = world({ [`${column?.x},${column?.y},${column?.z}`]: 'stone' })
    expect(siteFits(probe, lava)).toBe(false)
  })

  it('returns null in a world without usable ground', () => {
    expect(findPortalSite(() => null, CENTER)).toBeNull()
    expect(findPortalSite(() => 'water', CENTER)).toBeNull()
  })

  it('returns null on solid stone with no room to build', () => {
    expect(findPortalSite(() => 'stone', CENTER, 4)).toBeNull()
  })
})
