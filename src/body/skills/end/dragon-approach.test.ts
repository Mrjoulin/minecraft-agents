import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { Vec3 } from 'vec3'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { goNear } from '../prototype/index.js'
import { approachDragonTerrain } from './dragon-approach.js'

vi.mock('../prototype/index.js', () => ({ goNear: vi.fn() }))

it('reaches a verified one-block rise but cancels an unverified path before it is used', async () => {
  const floor = { name: 'end_stone', shapes: [[0, 0, 0, 1, 1, 1]] }
  const air = { name: 'air', shapes: [] }
  const start = new Vec3(0.5, 64, 0.5)
  const landing = new Vec3(1.5, 65, 0.5)
  const finder = { goal: null as object | null }
  const entity = { position: start.clone(), velocity: new Vec3(0, 0, 0), isValid: true, onGround: true }
  const bot = Object.assign(new EventEmitter(), {
    entity,
    blockAt: ({ x, y, z }: Vec3) => (z === 0 && (x === 0 || x === 1) ? (y <= 63 + x ? floor : air) : null),
    game: { dimension: 'the_end' },
    pathfinder: finder,
    entities: {},
    registry: { entitiesByName: {} },
    getControlState: () => false,
  })
  const ctx: BodyContext = {
    // The fake covers observed blocks and the owned goal before and after the supplied route.
    bot: bot as unknown as BodyContext['bot'],
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  const target = position(5.5, 66, 0.5)
  const step = (x: number) => ({ x, y: 65, z: 0.5, toBreak: [], toPlace: [], parkour: false })
  const paths = [[step(8.5)], [step(1.5)]]
  vi.mocked(goNear).mockImplementation(async ({ signal }) => {
    finder.goal = {}
    const path = paths.shift() ?? []
    await Promise.resolve()
    bot.emit('path_update', { path })
    finder.goal = null
    if (signal?.aborted) return false
    entity.position = landing
    return true
  })

  const signal = new AbortController().signal
  await expect(approachDragonTerrain(ctx, target, signal)).resolves.toBeUndefined()
  expect(entity.position).toEqual(start)
  await expect(approachDragonTerrain(ctx, target, signal)).resolves.toMatchObject({
    ok: true,
    out: { position: landing },
  })
  expect(vi.mocked(goNear).mock.calls.map(([, at, range]) => [at, range])).toEqual([
    [landing.floored(), 0],
    [landing.floored(), 0],
  ])
  expect(bot.listenerCount('path_update')).toBe(0)
})
