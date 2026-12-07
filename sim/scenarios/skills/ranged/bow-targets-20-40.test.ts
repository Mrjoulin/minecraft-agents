import { describe, expect, it, vi } from 'vitest'
import type { Body } from '../../../../src/contracts/index.js'
import { position } from '../../../../src/runtime/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { act } from './bow-targets-20-40.js'

function fixture(replies: { before?: string; after?: string; released?: number; build?: string } = {}) {
  let countQueries = 0
  let loadQueries = 0
  let attempts = 0
  let now = 0
  const query = vi.fn<SkillScenarioContext['rcon']['query']>((command) => {
    if (command.includes('if loaded')) {
      loadQueries++
      return Promise.resolve(loadQueries === 1 ? '' : 'The time is 1234')
    }
    if (command.includes('run fill')) return Promise.resolve(replies.build ?? 'Filled 470 blocks')
    if (command.includes('run tp')) return Promise.resolve('Teleported Archer')
    if (command.includes('run summon')) return Promise.resolve('Summoned new Armor Stand')
    if (command.includes('if entity')) {
      countQueries++
      const before = replies.before ?? 'Test passed, count: 10'
      const after = replies.after ?? 'Test passed, count: 3'
      return Promise.resolve(countQueries === 1 ? before : after)
    }
    return Promise.resolve('Gave 1 [Barrier]')
  })
  const invokeSkill = vi.fn<SkillScenarioContext['invokeSkill']>(() => {
    attempts++
    return Promise.resolve(
      attempts <= (replies.released ?? 8)
        ? { ok: true, out: { released: true }, took: 0 }
        : { ok: false, code: 'NO_PATH', detail: 'Line blocked', took: 0 },
    )
  })
  const nearestEntity = vi.fn<Body['nearestEntity']>(() => {
    if (attempts >= 10) return null
    return { id: attempts + 3, name: 'armor_stand', position: position(20, 304, 0) }
  })
  const ctx: SkillScenarioContext = {
    // The scenario asks the body only for a locally visible target.
    agents: { Archer: { nearestEntity } as unknown as Body },
    names: ['Archer'],
    rcon: { query, run: vi.fn(), ready: () => Promise.resolve(), close: () => Promise.resolve() },
    clock: {
      now: () => now,
      sleep: (ms) => {
        now += ms
        return Promise.resolve()
      },
    },
    record: vi.fn(),
    signal: new AbortController().signal,
    invokeSkill,
  }
  return {
    ctx,
    invokeSkill,
    awarded: () => query.mock.calls.some(([command]) => command === 'give Archer minecraft:barrier 1'),
  }
}

describe('20–40 block bow acceptance', () => {
  it('rejects a range command that did not build the platform', async () => {
    const f = fixture({ build: 'That position is not loaded' })
    await expect(act(f.ctx)).rejects.toThrow(/could not prepare bow range/i)
    expect(f.invokeSkill).not.toHaveBeenCalled()
    expect(f.awarded()).toBe(false)
  })

  it('rejects a missing initial target set instead of awarding a marker for zero stands', async () => {
    const f = fixture({ before: 'Test failed', after: 'Test failed' })
    await expect(act(f.ctx)).rejects.toThrow(/initial|expected/i)
    expect(f.invokeSkill).not.toHaveBeenCalled()
    expect(f.awarded()).toBe(false)
  })

  it('rejects an unreadable final count', async () => {
    const f = fixture({ after: 'Unknown or incomplete command' })
    await expect(act(f.ctx)).rejects.toThrow(/reply/i)
    expect(f.awarded()).toBe(false)
  })

  it('never credits more broken stands than confirmed arrow releases', async () => {
    const f = fixture({ released: 4 })
    await act(f.ctx)
    expect(f.awarded()).toBe(false)
  })

  it('awards seven verified breaks from eight releases', async () => {
    const f = fixture()
    await act(f.ctx)
    expect(f.awarded()).toBe(true)
  })
})
