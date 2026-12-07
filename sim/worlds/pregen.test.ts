import { describe, expect, it } from 'vitest'
import {
  CHUNK_SIZE_BLOCKS,
  MAX_CHUNKS_PER_COMMAND,
  PREGEN_CHUNKS_PER_COMMAND,
  countChunks,
  forceloadCommand,
  planForceload,
} from './pregen.js'
import type { PregenArea } from './manifest.js'

const area = (overrides: Partial<PregenArea> = {}): PregenArea => ({
  x: 0,
  z: 0,
  radiusChunks: 3,
  dimension: 'overworld',
  ...overrides,
})

describe('planForceload', () => {
  it('covers the square of chunks around the centre chunk', () => {
    const batches = planForceload(area())
    expect(batches).toHaveLength(1)
    expect(batches[0]).toEqual({
      dimension: 'overworld',
      fromX: -3 * CHUNK_SIZE_BLOCKS,
      fromZ: -3 * CHUNK_SIZE_BLOCKS,
      toX: 3 * CHUNK_SIZE_BLOCKS + CHUNK_SIZE_BLOCKS - 1,
      toZ: 3 * CHUNK_SIZE_BLOCKS + CHUNK_SIZE_BLOCKS - 1,
      chunks: 49,
    })
  })

  it('splits a large area into commands of at most 256 chunks', () => {
    const batches = planForceload(area({ radiusChunks: 16 }))
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.every((batch) => batch.chunks <= MAX_CHUNKS_PER_COMMAND)).toBe(true)
    expect(batches.reduce((sum, batch) => sum + batch.chunks, 0)).toBe(
      countChunks([area({ radiusChunks: 16 })]),
    )
  })

  it('honours a smaller command budget, as the RCON timeout requires', () => {
    const target = area()
    const batches = planForceload(target, PREGEN_CHUNKS_PER_COMMAND)
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.every((batch) => batch.chunks <= PREGEN_CHUNKS_PER_COMMAND)).toBe(true)
    expect(batches.reduce((sum, batch) => sum + batch.chunks, 0)).toBe(countChunks([target]))
  })

  it('uses the chunk that contains the centre block', () => {
    const [batch] = planForceload(area({ x: 31, z: -1, radiusChunks: 1 }))
    expect(batch).toMatchObject({ fromX: 0, fromZ: -32, toX: 47, toZ: 15 })
  })

  it('keeps the dimension and centres the nether areas independently', () => {
    const [batch] = planForceload(area({ x: -80, z: 192, radiusChunks: 1, dimension: 'the_nether' }))
    expect(batch?.dimension).toBe('the_nether')
    expect(batch).toMatchObject({ fromX: -96, fromZ: 176, toX: -49, toZ: 223 })
  })
})

describe('forceloadCommand', () => {
  const batch = {
    dimension: 'the_nether' as const,
    fromX: -96,
    fromZ: 176,
    toX: -49,
    toZ: 223,
    chunks: 9,
  }

  it('renders both add and remove in the batch dimension', () => {
    expect(forceloadCommand(batch, 'add')).toBe(
      'execute in minecraft:the_nether run forceload add -96 176 -49 223',
    )
    expect(forceloadCommand(batch, 'remove')).toBe(
      'execute in minecraft:the_nether run forceload remove -96 176 -49 223',
    )
  })
})
