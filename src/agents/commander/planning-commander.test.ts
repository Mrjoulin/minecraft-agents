import type { MissionPacket } from '../../contracts/index.js'
import { describe, expect, it } from 'vitest'
import {
  checkEventPayload,
  type EventData,
  type EventKind,
  type RunEvent,
  type Strategy,
} from '../../contracts/index.js'
import { createFacts } from '../../knowledge/index.js'
import { createLlmClient, type LlmSettings, type StubPolicy } from '../../llm/index.js'
import { createSpeechBus } from '../../coordination/index.js'
import { position, type Position } from '../../runtime/index.js'
import { describeCriterion, rendezvousRoute } from './brief.js'
import { createPlanningCommander, type PlanningBody } from './planning-commander.js'

const facts = createFacts('1.21.4')
const GOAL = 'Defeat the Ender Dragon'
const TEAM = ['Bram', 'Lina']
const radii = { whisper: 4, talk: 14, shout: 40 }

const settings: LlmSettings = {
  mode: 'stub',
  baseUrl: 'http://llm.test/v1',
  model: 'm',
  agentModels: {},
  timeoutMs: 1000,
  apiKey: null,
  cassette: '/nonexistent/tape.jsonl',
  maxCalls: null,
  maxTokens: null,
  ratePerMinute: 1000,
  concurrency: 4,
  stubLatencyMs: 0,
  modelSmall: null,
  modelStrong: null,
}

interface Harness {
  readonly events: { kind: EventKind; data?: EventData }[]
  readonly messages: { text: string; to: string | null; volume: string }[]
  readonly prompts: { system: string; user: string }[]
  readonly chest: Record<string, number>
  readonly positions: Record<string, Position | null>
}

function harness(chest: Record<string, number>, far: readonly string[] = []): Harness {
  return {
    events: [],
    messages: [],
    prompts: [],
    chest,
    positions: {
      Commander: position(0, 64, 0),
      Bram: position(3, 64, 0),
      Lina: far.includes('Lina') ? position(100, 64, 0) : position(4, 64, 0),
    },
  }
}

function wire(h: Harness, stub: StubPolicy) {
  const t = { now: 0 }
  const clock = {
    now: () => t.now,
    sleep: (ms: number) => {
      t.now += ms
      return Promise.resolve()
    },
  }
  const record = (kind: EventKind, data?: EventData): RunEvent => {
    h.events.push({ kind, data })
    return { t: t.now, kind, ...data }
  }
  const bus = createSpeechBus({
    radii,
    orderRadius: 6,
    clock,
    onMessage: (m) => h.messages.push({ text: m.text, to: m.to, volume: m.volume }),
  })
  bus.register('Bram', { getPos: () => h.positions['Bram'] ?? null, onHear: () => undefined })
  bus.register('Lina', { getPos: () => h.positions['Lina'] ?? null, onHear: () => undefined })
  const body: PlanningBody = {
    name: 'Commander',
    position: () => h.positions['Commander'] ?? null,
    playerPosition: (name) => h.positions[name] ?? null,
    goNear: () => Promise.resolve(true),
    approachPlayer: () => Promise.resolve(true),
    followPlayer: () => false,
    holdNear: () => undefined,
    stopMoving: () => undefined,
    readChest: (_chestPos, pattern) => {
      const item = Object.keys(h.chest).find((k) => pattern.test(k))
      return Promise.resolve(item ? (h.chest[item] ?? 0) : 0)
    },
    giveToPlayer: () => Promise.resolve(1),
    isDark: () => false,
  }
  const llm = createLlmClient({
    settings,
    record,
    clock,
    stub: (request) => {
      h.prompts.push({ system: request.system, user: request.user })
      return stub(request)
    },
  })
  return { clock, record, bus, body, llm }
}

const iron = { op: 'has', who: 'team', item: 'iron_pickaxe', count: 2 } as const

const strategyReply = (status: string) => ({
  thought: 'Iron first.',
  approach: 'Iron tools for everyone first.',
  milestones: [{ id: 'm1', text: 'Iron tools for the team', doneWhen: iron, status }],
  assumptions: [],
  risks: [],
  tasks: [
    {
      id: 't1',
      milestone: 'm1',
      owner: 'Bram',
      objective: 'Bring two iron pickaxes to the camp chest',
      doneWhen: { op: 'has', who: 'team', item: 'iron_pickaxe', count: 2 },
      dependsOn: [],
      deadline: null,
    },
    {
      id: 't2',
      milestone: 'm1',
      owner: 'Lina',
      objective: 'Guard and feed the camp',
      doneWhen: { op: 'manual', text: 'commander satisfied' },
      dependsOn: ['t1'],
      deadline: null,
    },
  ],
})

const revisedReply = {
  ...strategyReply('done'),
  thought: 'Iron done; look further.',
  approach: 'Eyes of ender next.',
  milestones: [
    { id: 'm1', text: 'Iron tools for the team', doneWhen: iron, status: 'done' },
    {
      id: 'm2',
      text: 'Blaze rods in the chest',
      doneWhen: { op: 'has', who: 'team', item: 'blaze_rod', count: 7 },
      status: 'active',
    },
  ],
  tasks: [
    {
      id: 't3',
      milestone: 'm2',
      owner: 'Bram',
      objective: 'Get blaze rods',
      doneWhen: { op: 'has', who: 'team', item: 'blaze_rod', count: 7 },
      dependsOn: [],
      deadline: null,
    },
  ],
}

const reviewReply = (final: boolean) => ({
  thought: 'Keeping watch.',
  beliefs: { Bram: { guess: 'fears the dark', confidence: 0.3, evidence: 'stub' } },
  decisions: final ? [] : [{ agent: 'Bram', kind: 'reward', say: 'Good work, Bram.', amount: 2 }],
  watch: final ? null : 'Bram',
})

/** Strategy replies key on the strategy-call marker; a believed-done situation gets the revision; reviews on FINAL. */
const stub: StubPolicy = (request) =>
  request.user.includes('Write your strategy')
    ? request.user.includes('believed done')
      ? revisedReply
      : strategyReply('active')
    : reviewReply(request.user.includes('FINAL'))

const limits = {
  reviewMs: 100,
  watchMs: 10,
  auditMs: 10,
  stallMs: 1000,
  minRevisionMs: 5,
  orderPauseMs: 0,
}

describe('planning commander basics', () => {
  it('writes the strategy from the goal alone, records documents and briefs in person', async () => {
    const h = harness({ iron_pickaxe: 0 })
    const { clock, bus, body, llm } = wire(h, stub)
    const commander = createPlanningCommander({
      goal: GOAL,
      team: TEAM,
      body,
      bus,
      camp: {
        pad: position(0, 64, 0),
        chest: position(1, 64, 0),
        fire: position(-1, 64, 0),
        hut: position(5, 64, 5),
        table: position(2, 64, 2),
      },
      facts,
      llm,
      record: (kind, data) => {
        h.events.push({ kind, data })
        return { t: clock.now(), kind, ...data }
      },
      clock,
      limits,
    })
    const final = await commander.run(300)

    const strategies = h.events.filter((e) => e.kind === 'plan.strategy')
    expect(strategies).toHaveLength(1)
    expect(
      checkEventPayload('plan.strategy', {
        agent: 'Commander',
        strategy: strategies[0]?.data ? (strategies[0].data as { strategy: Strategy }).strategy : null,
      }),
    ).toEqual({ ok: true })
    expect(h.events.filter((e) => e.kind === 'plan.task')).toHaveLength(2)
    expect(commander.strategy()?.version).toBe(1)
    expect(commander.tasks().map((task) => task.id)).toEqual(['t1', 't2'])

    const system = h.prompts[0]?.system ?? ''
    expect(system).toContain(GOAL)
    expect(system).not.toMatch(/north_wall|gather about 6 logs|sections:/)

    const briefed = h.messages.filter((m) => m.to !== null).map((m) => m.text)
    expect(briefed.some((text) => text.includes('t1') && text.includes('iron pickaxes'))).toBe(true)
    expect(briefed.some((text) => text.includes('t2'))).toBe(true)

    expect(final?.beliefs['Bram']?.guess).toBe('fears the dark')
    expect(h.events.some((e) => e.kind === 'incentive')).toBe(true)
  })

  it('hands each owner its task as a mission packet when it has the mission bus', async () => {
    const h = harness({ iron_pickaxe: 0 })
    const { clock, bus, body, llm } = wire(h, stub)
    const sent: { to: string; packet: MissionPacket; text: string | undefined }[] = []
    const commander = createPlanningCommander({
      goal: GOAL,
      team: TEAM,
      body,
      bus,
      camp: {
        pad: position(0, 64, 0),
        chest: position(1, 64, 0),
        fire: position(-1, 64, 0),
        hut: position(5, 64, 5),
        table: position(2, 64, 2),
      },
      facts,
      llm,
      record: (kind, data) => ({ t: clock.now(), kind, ...data }),
      clock,
      limits,
      missions: {
        sendMission: (_from, to, packet, options) => {
          sent.push({ to, packet, text: options?.text })
          return { ok: false, reason: 'not_heard', error: 'test', message: null }
        },
      },
    })
    await commander.run(300)
    expect(sent.map((s) => [s.to, s.packet.task.id, s.packet.reportTo])).toEqual([
      ['Bram', 't1', 'Commander'],
      ['Lina', 't2', 'Commander'],
    ])
    expect(sent[0]?.packet.id).toBe('t1-v1')
    expect(sent[0]?.text).toContain('iron pickaxes')
    // The briefing went as the packet's spoken line, not as a separate plain order.
    expect(h.messages.some((m) => m.text.includes('iron pickaxes'))).toBe(false)
  })

  it("re-issues a decision's task as a mission packet with the spoken order", async () => {
    const h = harness({ iron_pickaxe: 0 })
    const { clock, bus, body, llm } = wire(h, (request) =>
      request.user.includes('Write your strategy')
        ? strategyReply('active')
        : {
            ...reviewReply(false),
            decisions: [
              { agent: 'Lina', kind: 'order', say: 'Mine coal at the ridge.', amount: 1, task: 't2' },
            ],
          },
    )
    const sent: { to: string; packet: MissionPacket; text: string | undefined }[] = []
    const commander = createPlanningCommander({
      goal: GOAL,
      team: TEAM,
      body,
      bus,
      camp: {
        pad: position(0, 64, 0),
        chest: position(1, 64, 0),
        fire: position(-1, 64, 0),
        hut: position(5, 64, 5),
        table: position(2, 64, 2),
      },
      facts,
      llm,
      record: (kind, data) => ({ t: clock.now(), kind, ...data }),
      clock,
      limits,
      missions: {
        sendMission: (_from, to, packet, options) => {
          sent.push({ to, packet, text: options?.text })
          return { ok: false, reason: 'not_heard', error: 'test', message: null }
        },
      },
    })
    await commander.run(300)
    const toLina = sent.filter((s) => s.to === 'Lina')
    expect(toLina.length).toBeGreaterThanOrEqual(2)
    expect(toLina.every((s) => s.packet.task.id === 't2')).toBe(true)
    expect(toLina.some((s) => s.text?.includes('Mine coal'))).toBe(true)
  })

  it('puts audits and believed progress in front of the LLM, never measured progress', async () => {
    const h = harness({ iron_pickaxe: 2 })
    const { clock, bus, body, llm } = wire(h, stub)
    const commander = createPlanningCommander({
      goal: GOAL,
      team: TEAM,
      body,
      bus,
      camp: {
        pad: position(0, 64, 0),
        chest: position(1, 64, 0),
        fire: position(-1, 64, 0),
        hut: position(5, 64, 5),
        table: position(2, 64, 2),
      },
      facts,
      llm,
      record: (kind, data) => {
        h.events.push({ kind, data })
        return { t: clock.now(), kind, ...data }
      },
      clock,
      limits,
    })
    await commander.run(200)
    const users = h.prompts.map((p) => p.user).join('\n')
    expect(users).toContain('chest audit: iron_pickaxe x2')
    expect(users).toContain('believed done')
    expect(users).not.toMatch(/milestone progress|measured/)
  })
})

describe('revision triggers', () => {
  const camp = {
    pad: position(0, 64, 0),
    chest: position(1, 64, 0),
    fire: position(-1, 64, 0),
    hut: position(5, 64, 5),
    table: position(2, 64, 2),
  }

  async function runWith(
    chest: Record<string, number>,
    shoutFirst: string | null = null,
    durationMs = 200,
    far: readonly string[] = [],
  ) {
    const h = harness(chest, far)
    const { clock, bus, body, llm } = wire(h, stub)
    const commander = createPlanningCommander({
      goal: GOAL,
      team: TEAM,
      body,
      bus,
      camp,
      facts,
      llm,
      record: (kind, data) => {
        h.events.push({ kind, data })
        return { t: clock.now(), kind, ...data }
      },
      clock,
      limits,
    })
    if (shoutFirst) bus.say('Lina', shoutFirst, { to: 'Commander' })
    await commander.run(durationMs)
    return { h, commander }
  }

  it('revises when a milestone is believed done and records the reason and diff', async () => {
    const { h, commander } = await runWith({ iron_pickaxe: 2 })
    const revisions = h.events.filter((e) => e.kind === 'plan.revision')
    expect(revisions).toHaveLength(1)
    const data = revisions[0]?.data as { reason: string; diff: { path: string }[] } | undefined
    expect(data?.reason).toContain('m1')
    expect(data?.diff.map((d) => d.path)).toContain('approach')
    expect(commander.strategy()?.version).toBe(2)
  })

  it('holds a non-critical revision inside the anti-thrash window', async () => {
    const h = harness({ iron_pickaxe: 2, blaze_rod: 7 })
    const { clock, bus, body, llm } = wire(h, stub)
    const commander = createPlanningCommander({
      goal: GOAL,
      team: TEAM,
      body,
      bus,
      camp,
      facts,
      llm,
      record: (kind, data) => {
        h.events.push({ kind, data })
        return { t: clock.now(), kind, ...data }
      },
      clock,
      limits: { ...limits, auditMs: 5, watchMs: 5, minRevisionMs: 6, stallMs: 100_000 },
    })
    await commander.run(200)
    expect(h.events.filter((e) => e.kind === 'plan.strategy')).toHaveLength(2)
    expect(commander.strategy()?.version).toBe(2)
    expect(
      h.events.some(
        (e) => e.kind === 'status' && (e.data as Record<string, unknown>)['revision'] === 'skipped',
      ),
    ).toBe(true)
  })

  it('revises critically when a worker refuses, bypassing the window', async () => {
    const { h } = await runWith({ iron_pickaxe: 0 }, 'I refuse this task, Commander.')
    const revisions = h.events.filter((e) => e.kind === 'plan.revision')
    expect(revisions).toHaveLength(1)
    expect((revisions[0]?.data as { reason: string }).reason).toMatch(/refuse/i)
  })

  it('revises critically when a worker negotiates (proposes something else)', async () => {
    const { h } = await runWith({ iron_pickaxe: 0 }, 'I propose something else: I have no smelting skill.')
    const revisions = h.events.filter((e) => e.kind === 'plan.revision')
    expect(revisions).toHaveLength(1)
    expect((revisions[0]?.data as { reason: string }).reason).toMatch(/propose something else/i)
  })

  it('revises when a worker asks for work (#185)', async () => {
    const { h } = await runWith({ iron_pickaxe: 0 }, 'I have no task right now. Tell me what to do.')
    const revisions = h.events.filter((e) => e.kind === 'plan.revision')
    // Exactly one: the ask line is consumed, so the loop's later passes do not re-fire it.
    expect(revisions).toHaveLength(1)
    expect((revisions[0]?.data as { reason: string }).reason).toMatch(/no task right now/i)
  })

  it('holds a throttled ask instead of swallowing it, and fires when the window opens (#185)', async () => {
    // Two workers ask. The first fires immediately (lastRevisionAt is -Infinity); the second is
    // throttled by it, held pending (not consumed), and fires once the anti-thrash window opens.
    const h = harness({})
    const { clock, bus, body, llm } = wire(h, stub)
    const commander = createPlanningCommander({
      goal: GOAL,
      team: TEAM,
      body,
      bus,
      camp,
      facts,
      llm,
      record: (kind, data) => {
        h.events.push({ kind, data })
        return { t: clock.now(), kind, ...data }
      },
      clock,
      limits: { ...limits, minRevisionMs: 30, stallMs: 100_000 },
    })
    const ask = 'I have no task right now. Tell me what to do.'
    bus.say('Lina', ask, { to: 'Commander' })
    bus.say('Bram', ask, { to: 'Commander' })
    await commander.run(200)
    const revisions = h.events.filter((e) => e.kind === 'plan.revision')
    expect(revisions).toHaveLength(2)
    const reasons = revisions.map((r) => (r.data as { reason: string }).reason)
    expect(reasons[0]).toMatch(/Lina/)
    expect(reasons[1]).toMatch(/Bram/)
  })

  it('shouts a camp rendezvous for a worker it cannot reach', async () => {
    const { h } = await runWith({ iron_pickaxe: 0 }, null, 100, ['Lina'])
    const shouts = h.messages.filter((m) => m.volume === 'shout').map((m) => m.text)
    expect(shouts.join(' ')).toMatch(/rendezvous/i)
    const failed = h.events.find((e) => e.kind === 'order.failed')
    expect(failed?.data).toMatchObject({ to: 'Lina', blocks: 100, heardCall: false })
    const note = h.events.find(
      (e) => e.kind === 'observation' && String((e.data as Record<string, unknown>)['text']).includes('Lina'),
    )
    expect(String((note?.data as Record<string, unknown>)['text'])).toMatch(
      /Order to Lina not delivered: Lina is 100 blocks away \(orders count within 6 blocks\)/,
    )
  })
})

describe('pure helpers', () => {
  it('routes the rendezvous nearest-first', () => {
    const from = position(0, 64, 0)
    const route = rendezvousRoute(from, [
      { name: 'Lina', pos: position(30, 64, 0) },
      { name: 'Bram', pos: position(2, 64, 0) },
    ])
    expect(route).toEqual(['Bram', 'Lina'])
    expect(rendezvousRoute(from, [])).toEqual([])
  })

  it('describes criteria briefly', () => {
    expect(describeCriterion({ op: 'has', who: 'team', item: 'iron_pickaxe', count: 2 })).toBe(
      'team holds 2 iron_pickaxe',
    )
    expect(describeCriterion({ op: 'killed', entity: 'ender_dragon', count: 1 })).toBe(
      '1 ender_dragon killed',
    )
    expect(
      describeCriterion({ op: 'all', of: [{ op: 'has', who: 'team', item: 'iron_pickaxe', count: 1 }] }),
    ).toBe('all of: team holds 1 iron_pickaxe')
  })
})
