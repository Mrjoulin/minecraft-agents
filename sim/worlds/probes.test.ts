import { describe, expect, it } from 'vitest'
import type { ServerConsole } from '../../src/gm/index.js'
import { ensureEndPlatform, findNetherFloor, findWorldSpawn, scanSurface, surfaceKind } from './probes.js'
import { surveyWorld } from './survey.js'

interface Fake extends ServerConsole {
  readonly sent: string[]
}

function fakeConsole(reply: (command: string) => string): Fake {
  const sent: string[] = []
  return {
    sent,
    run: (command) => {
      sent.push(command)
    },
    query: (command) => {
      sent.push(command)
      return Promise.resolve(reply(command))
    },
    ready: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
}

const PASS = 'Test passed'
const FAIL = 'Test failed'

describe('surfaceKind', () => {
  it('retries while the chunk is not loaded and then answers', async () => {
    let calls = 0
    const rcon = fakeConsole(() => (++calls < 2 ? 'That position is not loaded' : PASS))
    await expect(surfaceKind(rcon, { x: 0, z: 0 }, { lava: false })).resolves.toBe('log')
    expect(calls).toBe(2)
  })

  it('checks lava only when asked and reads other blocks as other', async () => {
    const lava = fakeConsole((command) => (command.includes('minecraft:lava') ? PASS : FAIL))
    await expect(surfaceKind(lava, { x: 0, z: 0 }, { lava: true })).resolves.toBe('wet')
    await expect(surfaceKind(lava, { x: 0, z: 0 }, { lava: false })).resolves.toBe('other')
  })
})

describe('findWorldSpawn', () => {
  it('summons a marker, reads its position, and removes it', async () => {
    const rcon = fakeConsole((command) =>
      command.startsWith('data get entity')
        ? 'Marker has the following entity data: [48.5d, 70.0d, -16.5d]'
        : '',
    )
    await expect(findWorldSpawn(rcon)).resolves.toEqual({ x: 48, z: -17 })
    expect(rcon.sent[0]).toContain('summon minecraft:marker')
    expect(rcon.sent.at(-1)).toContain('kill @e[type=minecraft:marker')
  })

  it('fails with the reply when the position cannot be read', async () => {
    await expect(findWorldSpawn(fakeConsole(() => 'No entity was found'))).rejects.toThrow(
      /No entity was found/,
    )
  })
})

describe('scanSurface', () => {
  it('classifies each sample as trunk, water or other and releases the chunks', async () => {
    const rcon = fakeConsole((command) => {
      if (command.startsWith('execute positioned 0 ') && command.includes('#minecraft:logs')) return PASS
      if (command.startsWith('execute positioned 2 ') && command.includes('minecraft:water')) return PASS
      return FAIL
    })
    const grid = await scanSurface(rcon, { x: 2, z: 2 }, 2, 2)
    expect(grid.cells).toEqual(['log', 'wet', 'log', 'wet'])
    expect(rcon.sent[0]).toContain('forceload add')
    expect(rcon.sent.at(-1)).toContain('forceload remove')
  })
})

function netherReply(isAir: (x: number, y: number) => boolean, isLava: (y: number) => boolean) {
  return (command: string): string => {
    const at = /if block (-?\d+) (-?\d+) (-?\d+) minecraft:(air|lava)/.exec(command)
    if (!at) return ''
    const [x, y] = [Number(at[1]), Number(at[2])]
    const yes = at[4] === 'air' ? isAir(x, y) : isLava(y)
    return yes ? PASS : FAIL
  }
}

describe('findNetherFloor', () => {
  it('returns the lowest floor with headroom and skips a floor that is lava', async () => {
    // Air at y33-35 sits on a block at y32 that is lava; the next floor is the block at y36.
    const rcon = fakeConsole(
      netherReply(
        (_x, y) => (y >= 33 && y <= 35) || y >= 37,
        (y) => y === 32,
      ),
    )
    await expect(findNetherFloor(rcon, { x: 5, z: 7 })).resolves.toEqual({ x: 5, y: 37, z: 7 })
  })

  it('moves on to a column with room when the target column is a one-block island', async () => {
    // Only columns with x >= 15 have air above y40; the target column x = 5 and its surroundings are solid.
    const rcon = fakeConsole(
      netherReply(
        (x, y) => x >= 15 && y >= 40,
        () => false,
      ),
    )
    await expect(findNetherFloor(rcon, { x: 5, z: 0 })).resolves.toEqual({ x: 17, y: 40, z: 0 })
  })

  it('gives up with null when no column has a floor', async () => {
    await expect(
      findNetherFloor(
        fakeConsole(() => FAIL),
        { x: 0, z: 0 },
      ),
    ).resolves.toBeNull()
  })
})

describe('ensureEndPlatform', () => {
  it('places the obsidian platform and its air only when it is missing', async () => {
    let placed = false
    const rcon = fakeConsole((command) => {
      if (command.includes('run fill') && command.includes('obsidian')) placed = true
      if (command.includes('if block 100 48 0 minecraft:obsidian')) return placed ? PASS : FAIL
      return ''
    })
    await expect(ensureEndPlatform(rcon)).resolves.toEqual({ x: 100, y: 49, z: 0 })
    expect(rcon.sent.filter((c) => c.includes('run fill'))).toHaveLength(2)
  })

  it('leaves an existing platform alone', async () => {
    const rcon = fakeConsole((command) => (command.includes('if block 100 48 0') ? PASS : ''))
    await ensureEndPlatform(rcon)
    expect(rcon.sent.filter((c) => c.includes('run fill'))).toHaveLength(0)
  })
})

describe('surveyWorld', () => {
  it('measures structures from spawn, Nether ones from the portal exit under spawn', async () => {
    const rcon = fakeConsole((command) => {
      if (command.startsWith('data get entity'))
        return 'Marker has the following entity data: [0.5d, 70.0d, 0.5d]'
      if (command.includes('if block')) return FAIL
      if (command.includes('minecraft:stronghold'))
        return 'The nearest minecraft:stronghold is at [1000, ~, 0] (1000 blocks away)'
      if (command.includes('minecraft:village_plains'))
        return 'The nearest minecraft:village_plains is at [0, ~, 90] (90 blocks away)'
      if (command.includes('minecraft:fortress'))
        return 'The nearest minecraft:fortress is at [30, ~, 40] (50 blocks away)'
      return 'Could not find a structure of that type'
    })
    const survey = await surveyWorld(rcon)
    expect(survey.spawn).toEqual({ x: 0, z: 0 })
    expect(survey.spawnDry).toBe(true)
    expect(survey.stats).toEqual({ stronghold: 1000, village: 90, fortress: 50 })
    expect(survey.missing).toEqual(['bastion'])
    expect(rcon.sent.find((c) => c.includes('minecraft:fortress'))).toContain('positioned 0 64 0')
  })
})
