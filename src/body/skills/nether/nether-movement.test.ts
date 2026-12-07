import minecraftData from 'minecraft-data'
import pathfinder, { type Move } from 'mineflayer-pathfinder'
import type { Vec3 } from 'vec3'
import { expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { netherMovements } from './nether-movement.js'

function step(x: number, y: number): Move {
  return { x, y, z: 0, hash: '', remainingBlocks: 0, cost: 1, toBreak: [], toPlace: [], parkour: false }
}

it('rejects hazardous and unloaded footing and multi-block drops from candidate routes', () => {
  const safe = step(1, 0)
  const lava = step(2, 0)
  const magma = step(3, 0)
  const unloaded = step(4, 0)
  const drop = step(5, -2)
  const neighbors = vi.spyOn(pathfinder.Movements.prototype, 'getNeighbors')
  neighbors.mockReturnValue([safe, lava, magma, unloaded, drop])
  const loadedBlocks: Record<string, string> = { '(2, 0, 0)': 'lava', '(3, -1, 0)': 'magma_block' }
  const fake = {
    registry: minecraftData('1.21.4'),
    blockAt: (pos: Vec3) => (pos.x === unloaded.x ? null : { name: loadedBlocks[pos.toString()] ?? 'air' }),
  }
  try {
    const movement = netherMovements(fake as unknown as BodyContext['bot'])
    expect(movement.getNeighbors(step(0, 0))).toEqual([safe])
  } finally {
    neighbors.mockRestore()
  }
})
