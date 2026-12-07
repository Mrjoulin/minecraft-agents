import { describe, expect, it, vi } from 'vitest'
import type { SkillInvocation, SkillScenarioContext } from '../../../runner/index.js'
import { MARKER_ITEM } from '../../../suite/index.js'
import scenario, { act } from './night-survival-3.js'

const SURVIVOR = 'Survivor'
const MARKER_COMMAND = `give ${SURVIVOR} minecraft:${MARKER_ITEM} 1`
const START_DAY = 6
const dawn = (day: number): TrialStep => ({
  result: { ok: true, out: { method: 'shelter', day }, took: 1 },
  serverDay: day,
})
const cancelled: TrialStep = {
  result: { ok: false, code: 'CANCELLED', detail: 'Pre-empted by needs chain', took: 1 },
}

interface TrialStep {
  readonly result: SkillInvocation
  readonly serverDay?: number
}

function fixture(steps: readonly TrialStep[]) {
  const planned = [...steps]
  const controller = new AbortController()
  let day = START_DAY
  let markers = 0
  const query = vi.fn((command: string) => {
    if (command === 'time query day') return Promise.resolve(`The time is ${day}`)
    if (command === MARKER_COMMAND) {
      markers++
      return Promise.resolve(`Gave 1 [Barrier] to ${SURVIVOR}`)
    }
    throw new Error(`Unexpected command ${command}`)
  })
  const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined)
  const record = vi.fn<SkillScenarioContext['record']>()
  const invokeSkill = vi.fn<SkillScenarioContext['invokeSkill']>((_agent, skill) => {
    if (skill === 'equip_best') return Promise.resolve({ ok: true, out: {}, took: 0 })
    if (skill !== 'survive_night') throw new Error(`Unexpected skill ${skill}`)
    const step = planned.shift()
    if (!step) throw new Error('No more survival outcomes')
    day = step.serverDay ?? day
    return Promise.resolve(step.result)
  })
  const ctx: SkillScenarioContext = {
    names: [SURVIVOR],
    agents: {},
    clock: { now: () => 0, sleep },
    invokeSkill,
    record,
    signal: controller.signal,
    rcon: {
      query,
      ready: () => Promise.resolve(),
      close: () => Promise.resolve(),
      run: vi.fn(),
    },
  }
  return {
    ctx,
    controller,
    invokeSkill,
    query,
    sleep,
    record,
    setServerDay: (value: number) => {
      day = value
    },
    run: () => act(ctx),
    survives: () => invokeSkill.mock.calls.filter(([, skill]) => skill === 'survive_night').length,
    passes: (gameMinutes: number, deaths = 0) =>
      scenario.success({
        gameMinutes,
        team: { count: (item) => (item === MARKER_ITEM ? markers : 0), deaths },
        reached: () => false,
      }),
  }
}

describe('night-survival-3', () => {
  it('requires confirmed receipts in addition to the elapsed time and death gates', async () => {
    const trial = fixture([dawn(7), dawn(8), dawn(9)])
    expect(trial.passes(55)).toBe(false)
    await trial.run()
    expect(trial.survives()).toBe(3)
    expect(trial.query.mock.calls.at(-1)).toEqual([MARKER_COMMAND])
    expect(trial.passes(48.49)).toBe(false)
    expect(trial.passes(48.5, 1)).toBe(false)
    expect(trial.passes(48.5)).toBe(true)
  })

  it('retries a pre-emption while there is still time to verify the same dawn', async () => {
    const trial = fixture([dawn(7), cancelled, dawn(8), dawn(9)])
    await trial.run()
    expect(trial.survives()).toBe(4)
    expect(trial.sleep).toHaveBeenCalledOnce()
    expect(trial.passes(49)).toBe(true)
  })

  it.each([
    { title: 'duplicate dawn', steps: [dawn(7), dawn(7), dawn(8)], diagnostic: /expected.*8.*got.*7/i },
    { title: 'gap after a receipt', steps: [dawn(7), dawn(9), dawn(10)], diagnostic: /expected.*8.*got.*9/i },
    { title: 'missed first dawn', steps: [dawn(8), dawn(9), dawn(10)], diagnostic: /expected.*7.*got.*8/i },
    {
      title: 'unverified result',
      steps: [{ result: { ok: true, out: { method: 'shelter', day: '7' }, took: 1 } }, dawn(8), dawn(9)],
      diagnostic: /invalid dawn receipt/i,
    },
    {
      title: 'server day mismatch',
      steps: [{ ...dawn(7), serverDay: 6 }, dawn(8), dawn(9)],
      diagnostic: /server.*6/i,
    },
    {
      title: 'missed dawn during pre-emption',
      steps: [dawn(7), { ...cancelled, serverDay: 8 }, dawn(9)],
      diagnostic: /dawn 8.*unverified/i,
    },
    {
      title: 'skill timeout',
      steps: [
        { result: { ok: false, code: 'TIMEOUT', detail: 'Dawn not observed', took: 1 } },
        dawn(8),
        dawn(9),
      ],
      diagnostic: /TIMEOUT.*Dawn not observed/i,
    },
  ] satisfies { title: string; steps: readonly TrialStep[]; diagnostic: RegExp }[])(
    'reports $title without marking a pass',
    async ({ steps, diagnostic }) => {
      const trial = fixture(steps)
      await trial.run()
      expect(trial.query).not.toHaveBeenCalledWith(MARKER_COMMAND)
      expect(trial.passes(55)).toBe(false)
      expect(
        trial.record.mock.calls.some(
          ([kind, data]) =>
            kind === 'error' && typeof data?.message === 'string' && diagnostic.test(data.message),
        ),
      ).toBe(true)
    },
  )

  it('detects a dawn that passes during the retry delay before relaunching the skill', async () => {
    const trial = fixture([cancelled, dawn(8)])
    trial.sleep.mockImplementationOnce(() => {
      trial.setServerDay(7)
      return Promise.resolve()
    })
    await trial.run()
    expect(trial.survives()).toBe(1)
    expect(trial.query).not.toHaveBeenCalledWith(MARKER_COMMAND)
  })

  it('stops when the initial server day cannot be verified', async () => {
    const trial = fixture([])
    trial.query.mockResolvedValueOnce('Invalid day reply')
    await trial.run()
    expect(trial.invokeSkill).not.toHaveBeenCalled()
    expect(trial.query).not.toHaveBeenCalledWith(MARKER_COMMAND)
  })

  it('can abort during a retry even when the clock wait has not settled', async () => {
    const trial = fixture([cancelled, dawn(7), dawn(8)])
    trial.sleep.mockImplementation(() => new Promise<void>(() => undefined))
    const pending = trial.run()
    await vi.waitFor(() => {
      expect(trial.sleep).toHaveBeenCalledOnce()
    })
    trial.controller.abort()
    await pending
    expect(trial.survives()).toBe(1)
    expect(trial.query).not.toHaveBeenCalledWith(MARKER_COMMAND)
  })
})
