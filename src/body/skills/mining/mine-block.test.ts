import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { EventData } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { Block, BodyContext } from '../../context.js'
import { mineBlock } from './mine-block.js'

const STONE_PICKAXE = 'stone_pickaxe'

interface FakeBotState {
  readonly blocks: Map<string, Block>
  inventory: { name: string; type: number; count: number }[]
  heldItem: { name: string; type: number; count: number } | null
  cooked: number
}

const key = (position: Vec3) => `${position.x},${position.y},${position.z}`

function block(name: string, x: number, y: number, z: number): Block {
  // The test double only needs the two fields the mining helpers read.
  return { name, position: new Vec3(x, y, z) } as unknown as Block
}

function makeContext(options: { hidden?: boolean; rawIron?: number } = {}) {
  const state: FakeBotState = {
    blocks: new Map(),
    inventory: [{ name: STONE_PICKAXE, type: 856, count: 1 }],
    heldItem: null,
    cooked: options.rawIron ?? 0,
  }
  const air = (position: Vec3) => ({ name: 'air', position }) as unknown as Block
  const blockAt = (position: Vec3): Block | null => state.blocks.get(key(position)) ?? air(position)
  const bot = {
    username: 'Miner',
    entity: { position: new Vec3(0, 64, 0) },
    registry: {
      blocksByName: {
        iron_ore: {
          material: 'incorrect_for_wooden_tool',
          harvestTools: { '856': true, '866': true },
        },
      },
    },
    inventory: {
      items: () => [
        ...state.inventory,
        ...(state.cooked > 0 ? [{ name: 'raw_iron', type: 753, count: state.cooked }] : []),
      ],
    },
    get heldItem() {
      return state.heldItem
    },
    equip: vi.fn((item: { name: string; type: number; count: number }) => {
      state.heldItem = item
      return Promise.resolve()
    }),
    findBlocks: ({ matching }: { matching: (block: Block) => boolean }) =>
      [...state.blocks.values()].filter(matching).map((entry) => entry.position),
    blockAt,
    collectBlock: {
      collect: vi.fn((target: Block) => {
        state.blocks.delete(key(target.position))
        state.cooked += 1
        return Promise.resolve()
      }),
      cancelTask: vi.fn(() => Promise.resolve()),
    },
    stopDigging: vi.fn(),
    pathfinder: {
      setGoal: vi.fn(),
      movements: { liquidCost: 1, canSwim: true, maxDropDown: 4 },
    },
  }
  const controller = new AbortController()
  const ctx = {
    // The test double exposes only the Mineflayer surface used by mining.
    bot: bot as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
    signal: controller.signal,
    reportProgress: vi.fn<(data: EventData) => void>(),
  } satisfies BodyContext & { signal: AbortSignal; reportProgress: (data: EventData) => void }
  return {
    ctx,
    state,
    bot,
    controller,
    block: (name: string, x: number, y: number, z: number) => {
      const entry = block(name, x, y, z)
      state.blocks.set(key(entry.position), entry)
      return entry
    },
  }
}

describe('mineBlock', () => {
  it('equips the best pickaxe and collects the requested drops', async () => {
    const kit = makeContext()
    kit.block('iron_ore', 1, 64, 0)
    kit.block('iron_ore', 2, 64, 0)

    const result = await mineBlock(kit.ctx, { block: 'iron_ore', count: 2 })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.out).toEqual({ mined: 2, collected: 2 })
    expect(kit.bot.equip).toHaveBeenCalledTimes(1)
    expect(kit.state.heldItem?.name).toBe(STONE_PICKAXE)
    expect(kit.ctx.reportProgress).toHaveBeenLastCalledWith({ collected: 2, requested: 2 })
  })

  it('returns NO_TOOL when the inventory has no pickaxe that can harvest iron', async () => {
    const kit = makeContext()
    kit.state.inventory = [{ name: 'wooden_pickaxe', type: 851, count: 1 }]
    kit.block('iron_ore', 1, 64, 0)

    const result = await mineBlock(kit.ctx, { block: 'iron_ore', count: 1 })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('NO_TOOL')
    expect(kit.bot.equip).not.toHaveBeenCalled()
  })

  it('skips a block it could not reach and mines the next one', async () => {
    const kit = makeContext()
    const stuck = kit.block('iron_ore', 1, 64, 0)
    kit.block('iron_ore', 5, 64, 0)
    const collect = kit.bot.collectBlock.collect.getMockImplementation()
    kit.bot.collectBlock.collect.mockImplementation((target: Block) =>
      target === stuck
        ? Promise.reject(new Error('No path to the goal!'))
        : (collect?.(target) ?? Promise.resolve()),
    )

    const result = await mineBlock(kit.ctx, { block: 'iron_ore', count: 1 })

    expect(result.ok).toBe(true)
    expect(kit.bot.collectBlock.collect.mock.calls.filter(([target]) => target === stuck)).toHaveLength(1)
  })

  it('returns TARGET_GONE when fewer visible blocks exist than requested', async () => {
    const kit = makeContext()
    kit.block('iron_ore', 1, 64, 0)

    const result = await mineBlock(kit.ctx, { block: 'iron_ore', count: 2 })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('TARGET_GONE')
      expect(result.detail).toContain('1 of 2')
    }
  })

  it('does not see ores fully enclosed by stone', async () => {
    const kit = makeContext()
    const ore = kit.block('iron_ore', 1, 64, 0)
    for (const [dx, dy, dz] of [
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
      [1, 0, 0],
      [-1, 0, 0],
    ] as const) {
      kit.block('stone', ore.position.x + dx, ore.position.y + dy, ore.position.z + dz)
    }

    const result = await mineBlock(kit.ctx, { block: 'iron_ore', count: 1 })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('TARGET_GONE')
  })

  it('returns CANCELLED immediately when the signal is already aborted', async () => {
    const kit = makeContext()
    kit.controller.abort()
    kit.block('iron_ore', 1, 64, 0)

    const result = await mineBlock(kit.ctx, { block: 'iron_ore', count: 1 })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('CANCELLED')
  })
})
