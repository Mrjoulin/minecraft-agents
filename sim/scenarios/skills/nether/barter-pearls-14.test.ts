import { describe, expect, it, vi } from 'vitest'
import type { Body } from '../../../../src/contracts/index.js'
import type { SkillInvocation, SkillScenarioContext } from '../../../runner/index.js'
import scenario, { act } from './barter-pearls-14.js'

const TRADER = 'Trader'
const PIGLIN_ID = 17
const EQUIPPED = {
  ok: true,
  out: { equipped: [{ destination: 'head', item: 'golden_helmet' }] },
  took: 0,
} satisfies SkillInvocation

function fixture() {
  const caller = new AbortController()
  const nearestEntity = vi.fn<Body['nearestEntity']>(() => ({
    id: PIGLIN_ID,
    name: 'piglin',
    position: { x: 8, y: 64, z: 0 },
  }))
  const invokeSkill = vi
    .fn<SkillScenarioContext['invokeSkill']>()
    .mockResolvedValue({ ok: true, out: undefined, took: 0 })
  const sleep = vi.fn(() => {
    caller.abort()
    return Promise.resolve()
  })
  const context: SkillScenarioContext = {
    names: [TRADER],
    agents: { [TRADER]: { nearestEntity } as unknown as Body },
    rcon: { run: vi.fn(), query: vi.fn(), ready: vi.fn(), close: vi.fn() },
    clock: { now: () => 0, sleep },
    record: (kind, data) => ({ ...data, kind, t: 0 }),
    signal: caller.signal,
    invokeSkill,
  }
  return { caller, context, invokeSkill, nearestEntity, sleep }
}

describe('barter-pearls-14 setup', () => {
  it('equips the supplied helmet before the first barter and declares the equipment skill', async () => {
    const { context, invokeSkill, nearestEntity } = fixture()
    invokeSkill.mockImplementationOnce(() => {
      expect(nearestEntity).not.toHaveBeenCalled()
      return Promise.resolve(EQUIPPED)
    })

    await act(context)

    expect(scenario.tags).toContain('skill:equip_best')
    expect(invokeSkill).toHaveBeenNthCalledWith(1, TRADER, 'equip_best')
    expect(invokeSkill).toHaveBeenNthCalledWith(2, TRADER, 'barter', { piglinId: PIGLIN_ID })
    expect(nearestEntity).toHaveBeenCalledExactlyOnceWith(['piglin'], 24)
  })

  it('ends without a barter when the equipment skill fails', async () => {
    const { context, invokeSkill, nearestEntity, sleep } = fixture()
    invokeSkill.mockResolvedValueOnce({ ok: false, code: 'NO_MATERIAL', detail: 'Helmet missing', took: 0 })

    await act(context)

    expect(invokeSkill).toHaveBeenCalledExactlyOnceWith(TRADER, 'equip_best')
    expect(nearestEntity).not.toHaveBeenCalled()
    expect(sleep).not.toHaveBeenCalled()
  })

  it('ends without a barter if the run is cancelled while equipment is pending', async () => {
    const { caller, context, invokeSkill, nearestEntity, sleep } = fixture()
    let finishEquip: (result: SkillInvocation) => void = () => undefined
    invokeSkill.mockReturnValueOnce(
      new Promise<SkillInvocation>((resolve) => {
        finishEquip = resolve
      }),
    )

    const pending = act(context)
    caller.abort()
    finishEquip(EQUIPPED)
    await pending

    expect(invokeSkill).toHaveBeenCalledExactlyOnceWith(TRADER, 'equip_best')
    expect(nearestEntity).not.toHaveBeenCalled()
    expect(sleep).not.toHaveBeenCalled()
  })

  it('does not equip gear if the run is already cancelled', async () => {
    const { caller, context, invokeSkill } = fixture()
    caller.abort()

    await act(context)

    expect(invokeSkill).not.toHaveBeenCalled()
  })
})
