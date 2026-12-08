import type { Bot } from 'mineflayer'
import { describe, expect, it } from 'vitest'
import type { BodyContext } from '../context.js'
import { checkPlace, returnTo } from '../skills/navigation/return-to.js'
import { markPlaceSkill } from './mark-place.js'
import { createPlaceBook } from './place-book.js'
import { scanSurroundings } from './place-scan.js'

const IDS = { chest: 1, furnace: 2, stone: 3 }

interface FakeBlock {
  readonly type: number
  readonly visible: boolean
}

/** A bot whose world is a map of "x,y,z" to blocks; `findBlocks` returns those within the radius. */
function fakeBot(world: Readonly<Record<string, FakeBlock>>, dimension = 'minecraft:overworld') {
  const point = (key: string) => {
    const [x = 0, y = 0, z = 0] = key.split(',').map(Number)
    return { x, y, z }
  }
  return {
    registry: { blocksByName: { chest: { id: IDS.chest }, furnace: { id: IDS.furnace } } },
    game: { dimension },
    entity: { position: { x: 1.5, y: 64, z: 2.5 } },
    findBlocks: ({ matching, maxDistance }: { matching: number[]; maxDistance: number }) =>
      Object.entries(world)
        .filter(([, b]) => matching.includes(b.type))
        .map(([key]) => point(key))
        .filter((p) => Math.hypot(p.x - 1.5, p.y - 64, p.z - 2.5) <= maxDistance),
    blockAt: (p: { x: number; y: number; z: number }) => world[`${p.x},${p.y},${p.z}`] ?? null,
    canSeeBlock: (b: FakeBlock) => b.visible,
  } as unknown as Bot
}

describe('scanSurroundings', () => {
  const world = {
    '3,64,3': { type: IDS.chest, visible: true },
    '4,64,3': { type: IDS.chest, visible: true },
    '6,64,2': { type: IDS.furnace, visible: true },
    '9,64,9': { type: IDS.chest, visible: false },
    '90,64,0': { type: IDS.chest, visible: true },
  }

  it('notes what is in sight radius and visible, once, and nothing beyond or behind walls', () => {
    const book = createPlaceBook()
    const bot = fakeBot(world)
    scanSurroundings(bot, book, 28)
    scanSurroundings(bot, book, 28)
    expect(book.list().map((p) => [p.name, p.x, p.z])).toEqual([
      ['chest-1', 3, 3],
      ['furnace-1', 6, 2],
    ])
  })

  it('records the dimension without the namespace', () => {
    const book = createPlaceBook()
    scanSurroundings(fakeBot(world, 'minecraft:the_nether'), book, 28)
    expect(book.list()[0]?.dimension).toBe('the_nether')
  })
})

describe('return_to and mark_place over a place table', () => {
  function contextWith(book = createPlaceBook()) {
    const bot = fakeBot({})
    return { ctx: { bot, places: book } as unknown as BodyContext, book }
  }

  it('mark_place names the spot the bot stands on', async () => {
    const { ctx, book } = contextWith()
    const result = await markPlaceSkill.run(ctx, { name: 'base' }, new AbortController().signal)
    expect(result).toMatchObject({ ok: true, out: { name: 'base', x: 1, y: 64, z: 2 } })
    expect(book.resolve('base')).toMatchObject({ kind: 'marked' })
  })

  it('mark_place refuses a reserved name and fails plainly without a table', async () => {
    const { ctx } = contextWith()
    const signal = new AbortController().signal
    expect(await markPlaceSkill.run(ctx, { name: 'chest-1' }, signal)).toMatchObject({
      ok: false,
      code: 'REFUSED',
    })
    const bare = { bot: fakeBot({}) } as unknown as BodyContext
    expect(await markPlaceSkill.run(bare, { name: 'base' }, signal)).toMatchObject({
      ok: false,
      code: 'INTERNAL',
    })
    expect(markPlaceSkill.check?.({ places: [] }, { name: 'My Base' })).toContain('lowercase')
  })

  it('return_to resolves a seen place by name; an unknown one fails', async () => {
    const book = createPlaceBook()
    book.noteSighting({ kind: 'chest', x: 3, y: 64, z: 3, dimension: 'overworld' })
    const { ctx } = contextWith(book)
    expect(checkPlace({ places: book.names() }, { place: 'chest-1' })).toBeNull()
    expect(checkPlace({ places: book.names() }, { place: 'base' })).toContain('known places: chest-1')
    const missing = await returnTo(ctx, { place: 'base' })
    expect(missing).toMatchObject({ ok: false, code: 'NO_PATH' })
  })
})
