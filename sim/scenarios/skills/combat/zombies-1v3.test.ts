import { describe, expect, it, vi } from 'vitest'
import type { Body } from '../../../../src/contracts/index.js'
import { position } from '../../../../src/runtime/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import scenario, { act } from './zombies-1v3.js'

function fixture(initial = 'Test passed, count: 3', final = 'Test failed', wins = 3) {
  let time = 0
  let fightCalls = 0
  let counts = 0
  const query = vi.fn<SkillScenarioContext['rcon']['query']>((command) => {
    if (command.includes('if entity')) return Promise.resolve(counts++ === 0 ? initial : final)
    if (command.includes('item replace')) return Promise.resolve('Replaced a slot on Fighter')
    if (command.includes('run summon')) return Promise.resolve('Summoned new Zombie')
    return Promise.resolve('Gave 1 [Barrier]')
  })
  const invokeSkill = vi.fn<SkillScenarioContext['invokeSkill']>(() => {
    fightCalls++
    return Promise.resolve(
      fightCalls <= wins
        ? { ok: true, out: { swings: 4 }, took: 0 }
        : { ok: false, code: 'TIMEOUT', detail: 'Fight timed out', took: 0 },
    )
  })
  const nearestEntity = vi.fn<Body['nearestEntity']>(() => ({
    id: fightCalls + 1,
    name: 'zombie',
    position: position(8, 64, 0),
  }))
  const ctx: SkillScenarioContext = {
    agents: { Fighter: { nearestEntity } as unknown as Body },
    names: ['Fighter'],
    rcon: { query, run: vi.fn(), ready: () => Promise.resolve(), close: () => Promise.resolve() },
    clock: {
      now: () => time,
      sleep: (ms) => {
        time += ms
        return Promise.resolve()
      },
    },
    record: vi.fn(),
    signal: new AbortController().signal,
    invokeSkill,
  }
  return {
    ctx,
    query,
    invokeSkill,
    awarded: () => query.mock.calls.some(([command]) => command === 'give Fighter minecraft:barrier 1'),
  }
}

describe('one against three zombies acceptance', () => {
  it('requires all three initially spawned zombies', async () => {
    const f = fixture('Test failed')
    await expect(act(f.ctx)).rejects.toThrow(/initial|expected/i)
    expect(f.invokeSkill).not.toHaveBeenCalled()
    expect(f.awarded()).toBe(false)
  })

  it('requires actual fight success even when the arena is later reported empty', async () => {
    const f = fixture(undefined, undefined, 2)
    await act(f.ctx)
    expect(f.awarded()).toBe(false)
  })

  it('retreats once from dangerous footing and then confirms all three kills', async () => {
    const f = fixture()
    f.invokeSkill
      .mockResolvedValueOnce({ ok: false, code: 'DANGER', detail: 'Wet footing', took: 0 })
      .mockResolvedValueOnce({ ok: true, out: { position: position(0, 64, 0) }, took: 0 })
    await act(f.ctx)
    expect(f.invokeSkill.mock.calls.map(([, skill, args]) => [skill, args])).toEqual([
      ['fight', { id: 1 }],
      ['retreat', { id: 1 }],
      ['fight', { id: 1 }],
      ['fight', { id: 2 }],
      ['fight', { id: 3 }],
    ])
    expect(f.awarded()).toBe(true)
  })

  it('rejects an unreadable final zombie count', async () => {
    const f = fixture(undefined, 'Unknown or incomplete command')
    await expect(act(f.ctx)).rejects.toThrow(/reply/i)
    expect(f.awarded()).toBe(false)
  })

  it('equips the iron kit and credits three different confirmed kills', async () => {
    const f = fixture()
    await act(f.ctx)
    expect(f.query.mock.calls.filter(([command]) => command.includes('item replace'))).toHaveLength(6)
    expect(f.invokeSkill.mock.calls.map(([, , args]) => args)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])
    expect(f.awarded()).toBe(true)
  })

  it('does not pass on the same measurement tick as a death', () => {
    expect(
      scenario.success({ reached: () => false, gameMinutes: 0, team: { deaths: 1, count: () => 1 } }),
    ).toBe(false)
  })
})
