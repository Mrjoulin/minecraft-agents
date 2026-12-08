import { describe, expect, it } from 'vitest'
import type { ServerConsole } from '../../src/gm/index.js'
import { MILESTONE_IDS } from '../../src/gm/index.js'
import { createGameMeasurer } from './measurer.js'

const console_: ServerConsole = {
  run: () => undefined,
  query: () =>
    Promise.resolve(
      'Bram has the following entity data: [{count: 1, Slot: 0b, id: "minecraft:diamond_pickaxe"}]',
    ),
  ready: () => Promise.resolve(),
  close: () => Promise.resolve(),
}

const input = (reached: ReadonlySet<string>) => ({
  measure: [MILESTONE_IDS.diamondPickaxe],
  reached,
  agents: ['Bram'],
  console: console_,
  gameMs: 90_000,
  signal: new AbortController().signal,
})

describe('createGameMeasurer', () => {
  it('stamps a reached milestone with the game time', async () => {
    const reached = await createGameMeasurer().poll(input(new Set()))
    expect(reached).toEqual([{ id: MILESTONE_IDS.diamondPickaxe, gameMs: 90_000 }])
  })

  it('reports a milestone once', async () => {
    const reached = await createGameMeasurer().poll(input(new Set([MILESTONE_IDS.diamondPickaxe])))
    expect(reached).toEqual([])
  })
})
