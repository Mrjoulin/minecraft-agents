// The movement rules are asserted on a stub bot: only `bot.registry` is read, so the real
// 1.21.4 data covers the Movements construction and no server connection is needed.
import mc from 'minecraft-data'
import { describe, expect, it } from 'vitest'
import type { Bot } from 'mineflayer'
import { PATHFINDER_TICK_TIMEOUT_MS, configureMovement } from './connection.js'

/** Fields configureMovement sets on the pathfinder's runtime Movements object. */
interface MovementRules {
  canDig: boolean
  allow1by1towers: boolean
  scafoldingBlocks: number[]
  blocksCantBreak: Set<number>
}

describe('configureMovement', () => {
  it('caps the A* slice per tick, the search radius and the surface rules', () => {
    let moves: MovementRules | undefined
    const bot = {
      registry: mc('1.21.4'),
      // The breath reflex subscribes to physics ticks; the stub only needs to accept the listener.
      on: () => undefined,
      pathfinder: {
        setMovements: (next: MovementRules) => {
          moves = next
        },
      },
    } as unknown as Bot

    configureMovement(bot)

    // The A* slice is bounded well below the 50 ms physics tick: four bots computing paths in one
    // process must not stall the shared event loop into visible catch-up teleports.
    expect(bot.pathfinder.thinkTimeout).toBe(4000)
    expect(bot.pathfinder.tickTimeout).toBe(PATHFINDER_TICK_TIMEOUT_MS)
    expect(bot.pathfinder.tickTimeout).toBeLessThan(50)
    expect((bot.pathfinder as unknown as { searchRadius: number }).searchRadius).toBe(64)

    expect(moves).toBeDefined()
    expect(moves?.canDig).toBe(true)
    expect(moves?.allow1by1towers).toBe(false)
    expect(moves?.scafoldingBlocks).toEqual([])
    // Water: swimming allowed, crossings priced so a dry route wins (#202, #205).
    expect((moves as unknown as { liquidCost: number }).liquidCost).toBe(8)
    const data = mc('1.21.4')
    expect([...(moves?.blocksCantBreak ?? [])]).toContain(data.blocksByName.crafting_table?.id)
  })
})
