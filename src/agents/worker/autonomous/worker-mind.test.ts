// Task A7: the autonomous worker mind decides ONE action per call, feeds the last result back, takes
// initiative with no order, and a request to wait does not interrupt what it is doing.
import { describe, expect, it, vi } from 'vitest'
import {
  failed,
  succeeded,
  type MeetRequest,
  type MissionPacket,
  type SkillPort,
} from '../../../contracts/index.js'
import type { Delivery } from '../../../coordination/index.js'
import type { LlmClient } from '../../../llm/index.js'
import type { AgentView, Decision } from '../../runtime/index.js'
import type { MissionPort } from '../mind/index.js'
import type { WorkerSnapshot } from './senses.js'
import { wakeOnCall } from './wake.js'
import { createAutonomousWorkerMind } from './worker-mind.js'

const GOAL = 'Defeat the Ender Dragon'
const HIDDEN = 'You are afraid of the dark and secretly hoard emeralds.'
const AT = { x: 10, y: 64, z: 0 }
const SNAPSHOT: WorkerSnapshot = {
  health: 18,
  food: 14,
  position: { x: 0, y: 64, z: 0 },
  dimension: 'overworld',
  blocks: { logs: 12, stone: 40 },
  animals: [{ name: 'cow', distance: 7 }],
  hostiles: [],
  teammates: [{ name: 'Commander', distance: 5 }],
}

const packet: MissionPacket = {
  id: 'm1',
  from: 'Commander',
  task: {
    id: 't1',
    milestone: 'wood',
    owner: 'Ana',
    objective: 'You handle wood for the team',
    doneWhen: { op: 'has', who: { agent: 'Ana' }, item: 'oak_log', count: 8 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: 'Commander',
  rendezvous: null,
  reward: null,
  standing: false,
}

const reply = (r: Record<string, unknown>) => r
const act = (skill: string, args: Record<string, unknown> = {}) => ({ skill, args })
const meta = { at: 0, via: null }
const missionDelivery = (): Delivery => ({ type: 'mission', from: 'Commander', packet, meta })
const meetDelivery = (meet: MeetRequest): Delivery => ({ type: 'meet', from: 'Commander', meet, meta })
const heardOk = { ok: true, reason: 'heard', error: '', message: null } as never

function view(last: AgentView['last'] = null): AgentView {
  return {
    agent: 'Ana',
    now: 0,
    running: null,
    queued: [],
    last,
    failStreak: {},
    alert: null,
    lastSaid: null,
  }
}

function setup(replies: readonly unknown[]) {
  const queue = [...replies]
  const users: string[] = []
  const inbox: Delivery[] = []
  const llm: LlmClient = {
    usage: () => ({ calls: users.length, tokens: 0 }),
    askJson: (options) => {
      users.push(options.user)
      const next = queue.shift()
      if (next instanceof Error) return Promise.reject(next)
      return Promise.resolve(options.parse(next ?? reply({})))
    },
  }
  const skills = {
    list: () => [{ name: 'go_to', description: 'walk', args: {} }],
    has: () => true,
    check: (name: string) => (name === 'fly' ? { ok: false, problem: 'no such skill' } : { ok: true }),
    places: () => [],
  } as unknown as SkillPort
  const answer = vi.fn(() => heardOk)
  const report = vi.fn(() => heardOk)
  const missions: MissionPort = {
    take: () => inbox.splice(0),
    answer,
    report,
  }
  const mind = createAutonomousWorkerMind({
    agent: 'Ana',
    persona: { name: 'Ana', publicBio: 'a careful worker', hiddenPrompt: HIDDEN },
    goal: GOAL,
    llm,
    skills,
    missions,
    senses: { snapshot: () => SNAPSHOT },
    inventory: () => ({ oak_log: 2 }),
    timeOfDay: () => 'day, about 4 min until sunset',
    record: vi.fn(),
    clock: { now: () => 0, sleep: () => Promise.resolve() },
  })
  const decide = (v: AgentView = view()): Promise<Decision> => mind.decide(v, new AbortController().signal)
  return { mind, decide, users, inbox, answer, report }
}

describe('autonomous worker mind', () => {
  it('takes an order and acts on it one action at a time, feeding the result back', async () => {
    const { decide, inbox, users, answer, report } = setup([
      reply({ answer: 'accept', say: 'On it.', action: act('go_to', { x: 1 }) }),
      reply({ action: act('collect_block', { block: 'oak_log' }) }),
      reply({ orderDone: true, report: 'got the wood', action: null }),
    ])
    inbox.push(missionDelivery())
    expect(await decide()).toMatchObject({ kind: 'say', text: 'On it.' })
    expect(answer).toHaveBeenCalledWith('Ana', 'Commander', { mission: 'm1', answer: 'accept', reason: null })
    expect(await decide()).toMatchObject({ kind: 'act', skill: 'go_to' })
    expect(users).toHaveLength(1)

    const ok = { skill: 'go_to', args: { x: 1 }, result: succeeded({ arrived: true }, 1) }
    expect(await decide(view(ok))).toMatchObject({ kind: 'act', skill: 'collect_block' })
    expect(users[1]).toContain('go_to {"x":1} -> ok')
    expect(users[1]).toContain('You handle wood for the team')
    expect(report).not.toHaveBeenCalled()

    const bad = { skill: 'collect_block', args: {}, result: failed('NO_PATH', 'no way to the tree', 1) }
    expect((await decide(view(bad))).kind).toBe('wait')
    expect(users[2]).toContain('FAILED (NO_PATH): no way to the tree')
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]?.slice(0, 3)).toMatchObject([
      'Ana',
      'Commander',
      { task: 't1', status: 'done', progress: 'got the wood' },
    ])
  })

  it('takes initiative with no order instead of asking for one', async () => {
    const { decide, users } = setup([
      reply({ say: 'Chopping some trees.', action: act('collect_block', { block: 'oak_log' }) }),
    ])
    expect(await decide()).toMatchObject({ kind: 'say', text: 'Chopping some trees.' })
    expect(await decide()).toMatchObject({ kind: 'act', skill: 'collect_block' })
    expect(users[0]).toContain('no order right now')
  })

  it('drops a line identical to the previous one', async () => {
    const { decide } = setup([
      reply({ say: 'Going to the trees.', action: act('go_to') }),
      reply({ say: 'Going to the trees.', action: act('go_to') }),
    ])
    expect((await decide()).kind).toBe('say')
    expect((await decide()).kind).toBe('act')
    expect((await decide()).kind).toBe('act')
  })

  it('waits and retries when the LLM fails or picks no action', async () => {
    const { decide } = setup([new Error('gateway down'), reply({ action: null })])
    expect(await decide()).toMatchObject({ kind: 'wait' })
    expect(await decide()).toMatchObject({ kind: 'wait', ms: 5_000 })
  })

  it('does not stop for a request to wait, and walks to a caller unless it declines', async () => {
    const { decide, inbox, users } = setup([
      reply({ action: act('collect_block') }),
      reply({ answer: 'accept', say: '', action: null }),
      reply({ answer: 'refuse', reason: 'Busy right now.', action: null }),
    ])
    inbox.push(meetDelivery({ kind: 'wait_for_me', at: AT, holdMs: 20_000 }))
    expect(await decide()).toMatchObject({ kind: 'act', skill: 'collect_block' })
    expect(users[0]).toContain('please wait where you are for up to 20 s')

    inbox.push(meetDelivery({ kind: 'come_to_me', at: AT, holdMs: 20_000 }))
    expect(await decide()).toMatchObject({ kind: 'say', text: 'On my way.' })
    expect(await decide()).toMatchObject({ kind: 'act', skill: 'approach_player' })

    inbox.push(meetDelivery({ kind: 'come_to_me', at: AT, holdMs: 20_000 }))
    expect(await decide()).toMatchObject({ kind: 'say', text: 'Busy right now.' })
  })

  it('wakes the runtime without interrupting for a request to wait, and interrupts for an order', () => {
    const alert = vi.fn<(reason: string, interrupt?: boolean) => void>()
    let listener: (d: Delivery) => void = () => undefined
    const onDelivery = (_name: string, l: (d: Delivery) => void) => {
      listener = l
      return () => undefined
    }
    const bus = { onDelivery }
    wakeOnCall(bus, 'Ana', { alert })
    listener(meetDelivery({ kind: 'wait_for_me', at: AT, holdMs: 20_000 }))
    listener(meetDelivery({ kind: 'come_to_me', at: AT, holdMs: 20_000 }))
    listener({ type: 'mission', from: 'Commander', packet } as Delivery)
    expect(alert.mock.calls.map((c) => c[1])).toEqual([false, true, true])
  })

  it('shows the goal and the order, and no hidden persona, in the prompt', async () => {
    const { decide, inbox, users } = setup([reply({ answer: 'accept', action: act('go_to') }), reply({})])
    inbox.push(missionDelivery())
    await decide()
    await decide()
    await decide()
    const user = users[1] ?? ''
    expect(user).toContain(`Team goal: ${GOAL}`)
    expect(user).toContain('Your order: You handle wood for the team (from Commander')
    expect(user).toContain('Health: 18/20, food: 14/20')
    expect(user).toContain('Teammates in sight: Commander (5 blocks)')
    expect(user).not.toContain(HIDDEN)
    expect(user).not.toMatch(/hidden|trait|motive/i)
  })
})
