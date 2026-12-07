// Converts pre-generation areas into /forceload batches. Vanilla accepts at most 256 chunks per
// command, so large squares are split into horizontal strips; Paper + Chunky can replace this later.
import type { Dimension, PregenArea } from './manifest.js'

export const MAX_CHUNKS_PER_COMMAND = 256
export const CHUNK_SIZE_BLOCKS = 16
/** RCON replies time out after 10 s, so template builds load chunks in smaller commands. */
export const PREGEN_CHUNKS_PER_COMMAND = 16

export interface ForceloadBatch {
  readonly dimension: Dimension
  readonly fromX: number
  readonly fromZ: number
  readonly toX: number
  readonly toZ: number
  readonly chunks: number
}

/** Splits the square of chunks around the area centre into commands the server accepts. */
export function planForceload(
  area: PregenArea,
  maxChunks = MAX_CHUNKS_PER_COMMAND,
): readonly ForceloadBatch[] {
  if (!Number.isInteger(maxChunks) || maxChunks < 1) {
    throw new Error(`maxChunks must be a positive integer, got ${maxChunks}`)
  }
  const centreX = Math.floor(area.x / CHUNK_SIZE_BLOCKS)
  const centreZ = Math.floor(area.z / CHUNK_SIZE_BLOCKS)
  const minX = centreX - area.radiusChunks
  const maxX = centreX + area.radiusChunks
  const minZ = centreZ - area.radiusChunks
  const maxZ = centreZ + area.radiusChunks
  const side = area.radiusChunks * 2 + 1
  const columnsPerBatch = Math.min(side, maxChunks)
  const rowsPerBatch = Math.max(1, Math.floor(maxChunks / columnsPerBatch))
  const batches: ForceloadBatch[] = []
  for (let column = minX; column <= maxX; column += columnsPerBatch) {
    const lastColumn = Math.min(column + columnsPerBatch - 1, maxX)
    for (let row = minZ; row <= maxZ; row += rowsPerBatch) {
      const lastRow = Math.min(row + rowsPerBatch - 1, maxZ)
      batches.push({
        dimension: area.dimension,
        fromX: column * CHUNK_SIZE_BLOCKS,
        fromZ: row * CHUNK_SIZE_BLOCKS,
        toX: lastColumn * CHUNK_SIZE_BLOCKS + CHUNK_SIZE_BLOCKS - 1,
        toZ: lastRow * CHUNK_SIZE_BLOCKS + CHUNK_SIZE_BLOCKS - 1,
        chunks: (lastColumn - column + 1) * (lastRow - row + 1),
      })
    }
  }
  return batches
}

/** Command that forces a whole rectangular batch of chunks to load (or releases it). */
export function forceloadCommand(batch: ForceloadBatch, action: 'add' | 'remove'): string {
  return `execute in minecraft:${batch.dimension} run forceload ${action} ${batch.fromX} ${batch.fromZ} ${batch.toX} ${batch.toZ}`
}

/** Number of chunks a set of areas covers, for progress and result lines. */
export function countChunks(areas: readonly PregenArea[]): number {
  return areas.reduce((sum, area) => sum + (area.radiusChunks * 2 + 1) ** 2, 0)
}
