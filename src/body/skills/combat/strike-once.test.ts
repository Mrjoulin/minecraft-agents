import { Vec3 } from 'vec3'
import { expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { strikeOnce } from './index.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']

function fixture() {
  const target = { id: 17, isValid: true, height: 2, position: new Vec3(2, 64, 0) }
  const entities: Record<number, typeof target> = { [target.id]: target }
  const pathfinder = { goal: null as object | null, setGoal: vi.fn() }
  const state = { allowed: true, blocked: false }
  let finishAim: () => void = () => undefined
  const bot = {
    entities,
    entity: { position: new Vec3(0, 64, 0), onGround: true, height: 1.8, eyeHeight: 1.62 },
    heldItem: { name: 'iron_sword' },
    usingHeldItem: false,
    inventory: { slots: Array<{ name: string } | null>(46).fill(null), hotbarStart: 36, inventoryEnd: 45 },
    setQuickBarSlot: vi.fn<(slot: number) => void>(),
    pathfinder,
    getControlState: vi.fn(() => false),
    blockAt: vi.fn(() => ({ name: 'stone' })),
    world: { raycast: vi.fn(() => (state.blocked ? { name: 'stone' } : null)) },
    lookAt: vi.fn<(target: Vec3, force: boolean) => Promise<void>>(
      () =>
        new Promise((resolve) => {
          finishAim = resolve
        }),
    ),
    attack: vi.fn(),
    activateItem: vi.fn(),
    deactivateItem: vi.fn(),
  }
  const sleep = vi.fn(() => Promise.resolve())
  const ctx = { bot: bot as unknown as Bot, clock: { now: () => 0, sleep } }
  const controller = new AbortController()

  return {
    bot,
    target,
    state,
    sleep,
    controller,
    finishAim: () => {
      finishAim()
    },
    run: () => strikeOnce(ctx, target as unknown as Entity, controller.signal, () => state.allowed),
  }
}

it('releases exactly one stationary swing as soon as the bounded aim finishes', async () => {
  const trial = fixture()
  const result = trial.run()
  expect(trial.bot.lookAt).toHaveBeenCalledWith(new Vec3(2, 65, 0), true)
  expect(trial.bot.attack).not.toHaveBeenCalled()
  trial.finishAim()
  await expect(result).resolves.toMatchObject({ ok: true, out: { released: true } })
  expect(trial.bot.attack).toHaveBeenCalledExactlyOnceWith(trial.target)
  expect(trial.bot.pathfinder.setGoal).not.toHaveBeenCalled()
  expect(trial.bot.activateItem).not.toHaveBeenCalled()
  expect(trial.bot.deactivateItem).not.toHaveBeenCalled()
  expect(trial.sleep).not.toHaveBeenCalled()
})

it('selects a carried hotbar sword before aiming when a bow is still equipped', async () => {
  const trial = fixture()
  trial.bot.heldItem = { name: 'bow' }
  trial.bot.inventory.slots[41] = { name: 'diamond_sword' }
  trial.bot.setQuickBarSlot.mockImplementation((slot) => {
    const held = trial.bot.inventory.slots[trial.bot.inventory.hotbarStart + slot]
    if (held) trial.bot.heldItem = held
  })

  const result = trial.run()
  expect(trial.bot.setQuickBarSlot).toHaveBeenCalledExactlyOnceWith(5)
  expect(trial.bot.setQuickBarSlot).toHaveBeenCalledBefore(trial.bot.lookAt)
  expect(trial.bot.heldItem.name).toBe('diamond_sword')
  trial.finishAim()
  await expect(result).resolves.toMatchObject({ ok: true, out: { released: true } })
  expect(trial.bot.attack).toHaveBeenCalledExactlyOnceWith(trial.target)
})

it('rejects a caller-vetoed stance before aiming', async () => {
  const trial = fixture()
  trial.state.allowed = false
  await expect(trial.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
  expect(trial.bot.lookAt).not.toHaveBeenCalled()
  expect(trial.bot.attack).not.toHaveBeenCalled()
})

it.each([
  {
    name: 'replaced entity',
    code: 'TARGET_GONE',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.bot.entities[trial.target.id] = { ...trial.target }
    },
  },
  {
    name: 'target left reach',
    code: 'NO_PATH',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.target.position.x = 4
    },
  },
  {
    name: 'footing lost',
    code: 'DANGER',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.bot.entity.onGround = false
    },
  },
  {
    name: 'unsafe caller stance',
    code: 'DANGER',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.state.allowed = false
    },
  },
  {
    name: 'blocked hit line',
    code: 'NO_PATH',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.state.blocked = true
    },
  },
  {
    name: 'sword changed',
    code: 'NO_TOOL',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.bot.heldItem = { name: 'bow' }
    },
  },
  {
    name: 'another movement input owner',
    code: 'DANGER',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.bot.getControlState.mockReturnValue(true)
    },
  },
  {
    name: 'another pathfinder owner',
    code: 'DANGER',
    change: (trial: ReturnType<typeof fixture>) => {
      trial.bot.pathfinder.goal = {}
    },
  },
])('fails without a swing after aim if $name', async ({ code, change }) => {
  const trial = fixture()
  const result = trial.run()
  change(trial)
  trial.finishAim()
  await expect(result).resolves.toMatchObject({ ok: false, code })
  expect(trial.bot.attack).not.toHaveBeenCalled()
  expect(trial.bot.pathfinder.setGoal).not.toHaveBeenCalled()
})

it('cancels during aim and never attacks even if aim completes later', async () => {
  const trial = fixture()
  const result = trial.run()
  trial.controller.abort()
  await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  trial.finishAim()
  await Promise.resolve()
  expect(trial.bot.attack).not.toHaveBeenCalled()
})

it('bounds a stuck aim and still does not release a swing', async () => {
  vi.useFakeTimers()
  try {
    const trial = fixture()
    const result = trial.run()
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(result).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
    trial.finishAim()
    expect(trial.bot.attack).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
