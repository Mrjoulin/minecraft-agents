import { expect, it, vi } from 'vitest'
import type { Body } from '../../../../src/contracts/index.js'
import { position } from '../../../../src/runtime/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { act } from './bow-near-targets.js'

it('prepares a loaded level range and waits for each arrow before retrying or scoring', async () => {
  const targets = [25, 26, 27]
  let attempts = 0
  let now = 0
  let arrowInFlight = false
  const invokeSkill = vi.fn<SkillScenarioContext['invokeSkill']>(() => {
    attempts++
    arrowInFlight = attempts % 2 === 0
    return Promise.resolve(
      arrowInFlight
        ? { ok: true, out: { released: true }, took: 0 }
        : { ok: false, code: 'NO_PATH', detail: 'Line blocked', took: 0 },
    )
  })
  const nearestEntity: Body['nearestEntity'] = () => {
    const id = targets[0]
    return id === undefined ? null : { id, name: 'armor_stand', position: position(20, 303, 0) }
  }
  const sleep = vi.fn((ms: number) => {
    now += ms
    if (arrowInFlight) {
      targets.shift()
      arrowInFlight = false
    }
    return Promise.resolve()
  })
  const query = vi.fn<SkillScenarioContext['rcon']['query']>((command) => {
    if (command.includes('if loaded')) return Promise.resolve(now === 0 ? '' : 'The time is 1234')
    if (command.includes('run fill')) return Promise.resolve('Filled 270 blocks')
    if (command.includes('run tp')) return Promise.resolve('Teleported Archer')
    if (command.includes('run summon')) return Promise.resolve('Summoned new Armor Stand')
    if (command.includes('if entity'))
      return Promise.resolve(targets.length === 0 ? 'Test failed' : `Test passed, count: ${targets.length}`)
    return Promise.resolve('Gave 1 [Barrier]')
  })

  await act({
    agents: { Archer: { nearestEntity } as unknown as Body },
    names: ['Archer'],
    rcon: { query, run: vi.fn(), ready: () => Promise.resolve(), close: () => Promise.resolve() },
    clock: { now: () => now, sleep },
    record: vi.fn(),
    signal: new AbortController().signal,
    invokeSkill,
  })

  const load = 'execute at Archer if loaded ~-2 302 ~-3 if loaded ~24 302 ~6 run time query gametime'
  expect(query.mock.calls.slice(0, 7).map(([command]) => command)).toEqual([
    load,
    load,
    'execute at Archer run fill ~-2 302 ~-3 ~24 302 ~6 minecraft:smooth_stone',
    'execute at Archer run tp Archer ~ 303 ~',
    ...[0, 3, 6].map(
      (row) =>
        `execute at Archer run summon minecraft:armor_stand ~20 303 ~${row} {NoGravity:1b,Tags:["e1-target"]}`,
    ),
  ])
  expect(query.mock.invocationCallOrder[6]).toBeLessThan(invokeSkill.mock.invocationCallOrder[0] ?? 0)
  expect(invokeSkill.mock.calls.map(([, , args]) => args)).toEqual(
    [25, 25, 26, 26, 27, 27].map((entityId) => ({ entityId })),
  )
  expect(sleep.mock.calls).toEqual([[100], [900], [900], [900]])
  expect(query).toHaveBeenLastCalledWith('give Archer minecraft:barrier 1')
})
