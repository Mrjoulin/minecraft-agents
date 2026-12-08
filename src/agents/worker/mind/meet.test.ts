import { describe, expect, it, vi } from 'vitest'
import type { MeetRequest, WorkerMindReply } from '../../../contracts/index.js'
import { settleStep, startErrand } from './errand.js'
import { answerMeets, endHoldOnMission, errandDecision } from './meet.js'
import { DEFAULT_WORKER_MIND_OPTIONS, type MindCore } from './types.js'

const AT = { x: 10, y: 64, z: 0 }
const come: MeetRequest = { kind: 'come_to_me', at: AT, holdMs: 20_000 }
const wait: MeetRequest = { kind: 'wait_for_me', at: AT, holdMs: 8_000 }

const reply = (r: Partial<WorkerMindReply>): WorkerMindReply => ({
  thought: '',
  say: '',
  answer: null,
  reason: null,
  lookups: [],
  steps: [],
  ...r,
})

function coreWith(replies: WorkerMindReply[], now = { ms: 1_000 }) {
  const asked: string[] = []
  const notes: string[] = []
  const core = {
    deps: {
      agent: 'Lina',
      clock: { now: () => now.ms, sleep: () => Promise.resolve() },
      skills: { has: (name: string) => name !== 'fly' },
      inventory: () => ({}),
      position: () => ({ x: 0, y: 64, z: 0 }),
      record: vi.fn(),
      memory: { lines: () => [], note: (_kind: string, text: string) => notes.push(text) },
    },
    options: DEFAULT_WORKER_MIND_OPTIONS,
    ask: (situation: { trigger: string }) => {
      asked.push(situation.trigger)
      return Promise.resolve(replies.shift() ?? reply({}))
    },
    mission: null,
    waiting: [],
    runningStep: -1,
    says: [] as string[],
    meets: [] as { from: string; meet: MeetRequest }[],
    errand: null,
    holdUntil: 0,
    interrupted: false,
  } as unknown as MindCore
  return { core, asked, notes, now }
}

describe('errand', () => {
  it('runs its steps in order and ends when one fails or none is left', () => {
    const steps = [
      { do: 'walk', skill: 'go_to', args: {} },
      { do: 'close in', skill: 'approach_player', args: {} },
    ]
    const errand = startErrand('Commander', steps, 5_000)
    const second = settleStep(errand, true)
    expect(second?.steps.map((s) => s.skill)).toEqual(['approach_player'])
    expect(second && settleStep(second, true)).toBeNull()
    expect(settleStep(errand, false)).toBeNull()
  })
})

describe('requests to meet', () => {
  it('waits for someone who is coming, in short slices, until the time is up', async () => {
    const { core, asked, now } = coreWith([reply({ answer: 'accept' })])
    core.meets.push({ from: 'Commander', meet: wait })
    await answerMeets(core)
    expect(asked[0]).toMatch(
      /Commander is coming to you .*about 10 blocks .*wait where you are for up to 8 seconds/,
    )
    expect(errandDecision(core)).toMatchObject({ kind: 'wait', ms: 2_000 })
    now.ms += 7_000
    expect(errandDecision(core)).toMatchObject({ kind: 'wait', ms: 1_000 })
    now.ms += 1_000
    expect(errandDecision(core)).toBeNull()
  })

  it('may decline the wait: it then has no hold and what it was doing goes on', async () => {
    const { core, notes } = coreWith([reply({ answer: 'refuse', reason: 'Mid-task.' })])
    core.meets.push({ from: 'Commander', meet: wait })
    await answerMeets(core)
    expect(core.holdUntil).toBe(0)
    expect(errandDecision(core)).toBeNull()
    expect(notes[0]).toMatch(/Commander asked me to wait; I did not: Mid-task/)
  })

  it('stops waiting when the mission it waited for is handed over', async () => {
    const { core } = coreWith([reply({ answer: 'accept' })])
    core.meets.push({ from: 'Commander', meet: wait })
    await answerMeets(core)
    core.waiting.push({} as never)
    endHoldOnMission(core)
    expect(errandDecision(core)).toBeNull()
  })

  it('walks to the one who called when it agrees, and says it is on its way', async () => {
    const { core, asked } = coreWith([reply({ answer: 'accept' })])
    core.meets.push({ from: 'Commander', meet: come })
    await answerMeets(core)
    expect(asked[0]).toMatch(/Commander called you over .*about 10 blocks .*you may decline/)
    expect(core.says).toEqual(['On my way.'])
    expect(errandDecision(core)).toMatchObject({ kind: 'act', skill: 'go_to', args: { position: AT } })
  })

  it('plans its own steps when it has them, and drops the ones its body cannot do', async () => {
    const own = [
      { do: 'fly there', skill: 'fly', args: {} },
      { do: 'run there', skill: 'approach_player', args: { name: 'Commander' } },
    ]
    const { core } = coreWith([reply({ answer: 'accept', say: 'Coming.', steps: own })])
    core.meets.push({ from: 'Commander', meet: come })
    await answerMeets(core)
    expect(core.says).toEqual(['Coming.'])
    expect(core.errand?.steps.map((s) => s.skill)).toEqual(['approach_player'])
  })

  it('may decline; it then answers with its reason and does not move', async () => {
    const { core, notes } = coreWith([reply({ answer: 'refuse', reason: 'Too busy.' })])
    core.meets.push({ from: 'Commander', meet: come })
    await answerMeets(core)
    expect(core.errand).toBeNull()
    expect(core.says).toEqual(['Too busy.'])
    expect(errandDecision(core)).toBeNull()
    expect(notes[0]).toMatch(/did not: Too busy/)
  })
})
