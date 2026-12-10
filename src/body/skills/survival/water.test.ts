import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { isSurfaced, needsSwimOut, SWIM_OXYGEN_THRESHOLD, waterState } from './water.js'

type Bot = BodyContext['bot']
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }
const WATER = { name: 'water', boundingBox: 'empty' }
const DEEP_WATER = (point: Vec3) => (point.y < 65 ? STONE : point.y <= 66 ? WATER : AIR)
const SHALLOW_WATER = (point: Vec3) => (point.y < 65 ? STONE : point.y === 65 ? WATER : AIR)
const DRY_SHORE = (point: Vec3) => (point.y < 64 ? STONE : AIR)

function fixture(
  terrain: (point: Vec3) => typeof AIR,
  { oxygen = 20, onGround = false }: { oxygen?: number; onGround?: boolean } = {},
) {
  const entity = {
    position: new Vec3(0.5, 65, 0.5),
    velocity: new Vec3(0, 0, 0),
    height: 1.8,
    onGround,
  }
  const bot = { entity, blockAt: vi.fn(terrain), oxygenLevel: oxygen }
  // Only the body's own cells, ground contact and air are read from the client view.
  return { view: bot as unknown as Bot, entity, blockAt: bot.blockAt }
}

describe('water state', () => {
  it('detects a submerged body whose air is running low', () => {
    const { view } = fixture(DEEP_WATER, { oxygen: 10 })
    expect(waterState(view)).toEqual({ inWater: true, onGround: false, oxygen: 10 })
    expect(needsSwimOut(waterState(view))).toBe(true)
  })

  it('waits until the air reaches the swim threshold, not before', () => {
    const falling = fixture(DEEP_WATER, { oxygen: SWIM_OXYGEN_THRESHOLD + 1 })
    expect(needsSwimOut(waterState(falling.view))).toBe(false)
    const atThreshold = fixture(DEEP_WATER, { oxygen: SWIM_OXYGEN_THRESHOLD })
    expect(needsSwimOut(waterState(atThreshold.view))).toBe(true)
  })

  it('leaves a bot with full air and one standing in shallow water alone', () => {
    const floating = fixture(DEEP_WATER, { oxygen: 20 })
    expect(needsSwimOut(waterState(floating.view))).toBe(false)
    const wading = fixture(SHALLOW_WATER, { oxygen: 5, onGround: true })
    expect(needsSwimOut(waterState(wading.view))).toBe(false)
  })

  it('counts a bubble column as deep water', () => {
    const bubble = (point: Vec3) =>
      point.y === 66 ? { name: 'bubble_column', boundingBox: 'empty' } : DEEP_WATER(point)
    const { view } = fixture(bubble, { oxygen: 4 })
    expect(needsSwimOut(waterState(view))).toBe(true)
  })

  it('calls the swim over only on ground, out of the water, with the air coming back', () => {
    expect(isSurfaced(waterState(fixture(DRY_SHORE, { oxygen: 20, onGround: true }).view))).toBe(true)
    expect(isSurfaced(waterState(fixture(DRY_SHORE, { oxygen: 20, onGround: false }).view))).toBe(false)
    expect(isSurfaced(waterState(fixture(DRY_SHORE, { oxygen: 5, onGround: true }).view))).toBe(false)
    expect(isSurfaced(waterState(fixture(DEEP_WATER, { oxygen: 20, onGround: true }).view))).toBe(false)
  })
})
