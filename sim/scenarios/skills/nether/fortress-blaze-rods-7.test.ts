import { describe, expect, it, vi } from 'vitest'
import type { Body } from '../../../../src/contracts/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import scenario, { act } from './fortress-blaze-rods-7.js'

const HUNTER = 'Hunter'
const BLAZE_POSITION = { x: 1, y: 64, z: 1 }

describe('fortress-blaze-rods-7', () => {
  it('waits for a locally observed blaze and uses a fresh ID for each engagement', async () => {
    const controller = new AbortController()
    const nearestEntity = vi
      .fn<Body['nearestEntity']>()
      .mockReturnValueOnce(null)
      .mockReturnValueOnce({ id: 17, name: 'blaze', position: BLAZE_POSITION })
      .mockReturnValueOnce({ id: 81, name: 'blaze', position: BLAZE_POSITION })
    const body = { nearestEntity } as unknown as Body
    const invokeSkill = vi
      .fn<SkillScenarioContext['invokeSkill']>()
      .mockResolvedValueOnce({ ok: false, code: 'TARGET_GONE', detail: 'Blaze moved out of sight', took: 0 })
      .mockResolvedValueOnce({ ok: true, out: { blazeId: 81 }, took: 1 })
    const sleep = vi.fn(() => {
      if (sleep.mock.calls.length === 3) controller.abort()
      return Promise.resolve()
    })

    await act({
      names: [HUNTER],
      agents: { [HUNTER]: body },
      invokeSkill,
      clock: { now: () => 0, sleep },
      signal: controller.signal,
      rcon: { query: vi.fn(), run: vi.fn(), close: vi.fn(), ready: vi.fn() },
      record: vi.fn(),
    })

    expect(nearestEntity.mock.calls).toEqual([
      [['blaze'], 28],
      [['blaze'], 28],
      [['blaze'], 28],
    ])
    expect(invokeSkill.mock.calls).toEqual([
      [HUNTER, 'kill_blaze', { blazeId: 17 }],
      [HUNTER, 'kill_blaze', { blazeId: 81 }],
    ])
    expect(sleep).toHaveBeenCalledTimes(3)
  })

  it('requires seven rods in inventory within the original timeout', () => {
    const result = (rods: number) =>
      scenario.success({
        reached: () => false,
        team: { deaths: 0, count: (item) => (item === 'blaze_rod' ? rods : 0) },
        gameMinutes: 1,
      })
    expect(result(6)).toBe(false)
    expect(result(7)).toBe(true)
    expect(scenario.timeout.gameMinutes).toBe(20)
  })
})
