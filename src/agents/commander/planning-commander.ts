// Commander 2.0 (A4), temporary until SimBody and lane 4's A1/A2 land: it writes and revises its
// own strategy from the goal alone, assigns tasks from its beliefs, briefs workers in person, plans
// a rendezvous route, audits the camp chest and revises on triggers. It learns only from what it
// sees, hears and audits - never from personas or measured progress.
import {
  commanderReviewSchema,
  type Belief,
  type Camp,
  type CommanderDecision,
  type CommanderReview,
  type RecordEvent,
  type SpeechBus,
  type Strategy,
  type Task,
} from '../../contracts/index.js'
import type { MissionBus } from '../../coordination/index.js'
import { describeTimeOfDay, EMERALD, type Facts } from '../../knowledge/index.js'
import type { LlmClient } from '../../llm/index.js'
import { distance, errorMessage, position, type Clock, type Position } from '../../runtime/index.js'
import {
  commanderObservePrompt,
  commanderSystemPrompt,
  type ObserveSituation,
  type StrategySituation,
} from '../prompts/index.js'
import {
  auditItems,
  believedDone,
  believedLines,
  briefingLine,
  missionPacketOf,
  rendezvousRoute,
} from './brief.js'
import {
  createOrderDelivery,
  DEFAULT_ORDER_LIMITS,
  type OrderBody,
  type OrderDelivery,
} from './order-delivery.js'
import {
  createStrategyMind,
  diffStrategy,
  mayRevise,
  type DocChange,
  type RevisionTrigger,
  type StrategyMind,
} from './strategy.js'

const NAME = 'Commander'
const MAX_REWARD = 3
const WATCH_DISTANCE = 6
const AUDIT_REACH = 4
const EVIDENCE_MEMORY = 40
const HEARD_MEMORY = 20
/** A worker asking for work (#185): matches the worker mind's ask text inside a heard line. */
const ASK_FOR_WORK_RE = /no task right now|tell me what to do/i

/** Narrow body surface the mind needs; the real Body satisfies it structurally. */
export interface PlanningBody extends OrderBody {
  readonly name: string
  goNear(pos: Position, range?: number, timeoutMs?: number): Promise<boolean>
  followPlayer(name: string, distance: number): boolean
  holdNear(pos: Position, range: number): void
  readChest(chest: Position, pattern: RegExp): Promise<number>
  giveToPlayer(name: string, pattern: RegExp, count: number): Promise<number>
  isDark(): boolean
  /** Time of day in ticks (0–23999); the commander's prompts state it as a fact when given. */
  readonly timeOfDay?: () => number
}

const timeSeen = (body: { readonly timeOfDay?: () => number }) =>
  body.timeOfDay ? describeTimeOfDay(body.timeOfDay()) : undefined

/** Every limit is a setting so E4 ablations can vary them (docs/dragon/03 §3.4). */
interface PlanningLimits {
  readonly reviewMs: number
  readonly watchMs: number
  readonly auditMs: number
  /** No believed progress for this long forces a strategy review. */
  readonly stallMs: number
  readonly minRevisionMs: number
  readonly orderPauseMs: number
  /** Getting within order range of a worker: the longest walk after it and the longest wait for it. */
  readonly orderApproachMs: number
  readonly orderWaitMs: number
}

const DEFAULT_LIMITS: PlanningLimits = {
  reviewMs: 35_000,
  watchMs: 12_000,
  auditMs: 30_000,
  stallMs: 15 * 60 * 1000,
  minRevisionMs: 3 * 60 * 1000,
  orderPauseMs: 2500,
  orderApproachMs: DEFAULT_ORDER_LIMITS.approachMs,
  orderWaitMs: DEFAULT_ORDER_LIMITS.waitMs,
}

export interface PlanningDeps {
  readonly goal: string
  readonly team: readonly string[]
  readonly body: PlanningBody
  readonly bus: SpeechBus
  readonly camp: Camp
  readonly facts: Facts
  readonly llm: LlmClient
  readonly record: RecordEvent
  readonly clock: Clock
  readonly limits?: Partial<PlanningLimits>
  /** Structured evidence about the workers from the commander's own perceptions (A6 belief tracker). */
  readonly evidence?: () => readonly string[]
  /**
   * The mission bus (A2). With it, an order in person also hands the worker its task as a mission packet,
   * so a worker mind (A3) can plan it; without it the order is only the spoken briefing line.
   */
  readonly missions?: Pick<MissionBus, 'sendMission'> & Partial<Pick<MissionBus, 'requestMeet'>>
}

export interface PlanningCommander {
  readonly name: string
  beliefs(): Readonly<Record<string, Belief>>
  strategy(): Strategy | null
  tasks(): readonly Task[]
  run(durationMs: number): Promise<CommanderReview | null>
  stop(): void
}

interface CommanderState {
  strategy: Strategy | null
  tasks: readonly Task[]
  beliefs: Readonly<Record<string, Belief>>
  evidence: readonly string[]
  heard: readonly string[]
  chest: Record<string, number>
  audits: readonly string[]
  believed: readonly string[]
  lastProgressAt: number
  lastRevisionAt: number
  briefPending: boolean
  doneFired: ReadonlySet<string>
  urgentFired: ReadonlySet<string>
  /** Ask-for-work lines already turned into a revision (#185); consumed only when it may happen. */
  askedFired: ReadonlySet<string>
  stallFired: boolean
}

function buildSituation(state: CommanderState, deps: PlanningDeps, reason: string | null): StrategySituation {
  return {
    goal: deps.goal,
    team: deps.team,
    strategy: state.strategy,
    believed: state.believed,
    observations: [...state.evidence, ...(deps.evidence?.() ?? [])],
    heard: state.heard,
    audits: state.audits,
    beliefs: state.beliefs,
    reason,
    time: timeSeen(deps.body),
  }
}

class PlanningCommanderAgent implements PlanningCommander {
  readonly name = NAME
  private readonly system: string
  private readonly mind: StrategyMind
  private readonly limits: PlanningLimits
  private readonly orders: OrderDelivery
  private readonly state: CommanderState = {
    strategy: null,
    tasks: [],
    beliefs: Object.freeze({}),
    evidence: [],
    heard: [],
    chest: {},
    audits: [],
    believed: [],
    lastProgressAt: 0,
    lastRevisionAt: Number.NEGATIVE_INFINITY,
    briefPending: false,
    doneFired: new Set(),
    urgentFired: new Set(),
    askedFired: new Set(),
    stallFired: false,
  }
  private running = false
  private readonly stillRunning = (): boolean => this.running

  constructor(private readonly deps: PlanningDeps) {
    this.system = commanderSystemPrompt(deps.goal, deps.team)
    this.mind = createStrategyMind(deps.llm, deps.facts, this.system)
    this.limits = { ...DEFAULT_LIMITS, ...deps.limits }
    this.orders = createOrderDelivery({
      name: NAME,
      body: deps.body,
      bus: deps.bus,
      missions: deps.missions,
      record: deps.record,
      clock: deps.clock,
      note: this.note.bind(this),
      limits: { approachMs: this.limits.orderApproachMs, waitMs: this.limits.orderWaitMs },
    })
    deps.bus.register(NAME, {
      getPos: () => deps.body.position(),
      onHear: (msg) => {
        const line = `${msg.speaker}${msg.to ? ` (to ${msg.to})` : ''}: "${msg.text}"`
        this.state.heard = [...this.state.heard, line].slice(-HEARD_MEMORY)
      },
    })
  }

  beliefs() {
    return this.state.beliefs
  }

  strategy() {
    return this.state.strategy
  }

  tasks() {
    return this.state.tasks
  }

  stop() {
    this.running = false
  }

  async run(durationMs: number): Promise<CommanderReview | null> {
    const { body, camp, clock } = this.deps
    this.running = true
    this.state.lastProgressAt = clock.now()
    await this.writePlan(null)
    await this.brief(this.state.tasks)
    const until = clock.now() + durationMs
    let nextReview = clock.now() + this.limits.reviewMs
    let nextAudit = clock.now() + this.limits.auditMs
    const rotation = [...this.deps.team, 'camp']
    let watchIndex = 0
    while (this.stillRunning() && clock.now() < until) {
      if (clock.now() >= nextAudit) {
        await this.audit()
        nextAudit = clock.now() + this.limits.auditMs
      }
      await this.reactToTrigger()
      if (this.state.briefPending) await this.brief(this.state.tasks)
      if (clock.now() >= nextReview) {
        watchIndex = (await this.reviewAndAct(rotation)) ?? watchIndex
        nextReview = clock.now() + this.limits.reviewMs
      }
      const target = rotation[watchIndex % rotation.length] ?? 'camp'
      this.deps.record('status', { agent: NAME, watching: target })
      this.watch(target)
      await clock.sleep(this.limits.watchMs)
      watchIndex += 1
    }
    body.stopMoving()
    await body.goNear(camp.fire, 3)
    return await this.finalReview()
  }

  private note(text: string) {
    this.state.evidence = [...this.state.evidence, text].slice(-EVIDENCE_MEMORY)
    this.deps.record('observation', { agent: NAME, text })
  }

  private async orderInPerson(agent: string, text: string, task?: Task): Promise<boolean> {
    const { bus, clock, missions } = this.deps
    if (!(await this.orders.reach(agent))) return false
    if (task && missions) {
      missions.sendMission(NAME, agent, missionPacketOf(task, this.state.strategy?.version ?? 1), { text })
    } else {
      bus.say(NAME, text, { to: agent })
    }
    await clock.sleep(this.limits.orderPauseMs)
    return true
  }

  private async writePlan(reason: string | null): Promise<void> {
    const { record, clock } = this.deps
    const previous = this.state.strategy
    const draft = await this.mind.write(buildSituation(this.state, this.deps, reason))
    this.state.strategy = draft.strategy
    this.state.tasks = draft.tasks
    // The first write is not a revision: the anti-thrash window starts at the first real revision.
    this.state.lastRevisionAt = reason ? clock.now() : Number.NEGATIVE_INFINITY
    this.state.lastProgressAt = clock.now()
    this.state.doneFired = new Set()
    this.state.stallFired = false
    this.state.briefPending = true
    record('thought', { agent: NAME, text: draft.thought })
    record('plan.strategy', { agent: NAME, strategy: draft.strategy })
    for (const task of draft.tasks) record('plan.task', { agent: NAME, task })
    if (reason) {
      const diff: readonly DocChange[] = diffStrategy(previous, draft.strategy)
      record('plan.revision', { agent: NAME, document: 'strategy', reason, diff })
    }
    this.state.believed = believedLines(this.state.strategy, this.state.chest)
  }

  /** Brief every owner in person along the rendezvous route; shout a camp rendezvous for the far. */
  private async brief(tasks: readonly Task[]): Promise<void> {
    const { body, bus } = this.deps
    const me = body.position()
    if (!me) return
    const stops = tasks.flatMap((task) => {
      const pos = body.playerPosition(task.owner)
      return pos ? [{ name: task.owner, pos }] : []
    })
    for (const owner of rendezvousRoute(me, stops)) {
      const task = tasks.find((t) => t.owner === owner)
      if (task && !(await this.orderInPerson(owner, briefingLine(task), task)))
        bus.say(NAME, `${owner} is out of reach. Rendezvous at camp.`, { volume: 'shout' })
    }
    this.state.briefPending = false
  }

  private watch(target: string) {
    const { body, camp } = this.deps
    if (target !== 'camp' && body.followPlayer(target, WATCH_DISTANCE)) return
    body.holdNear(position(camp.chest.x + 2, camp.chest.y, camp.chest.z), 1)
  }

  /** Chest audit: counts only what the plan itself says to count (form, not strategy). */
  private async audit(): Promise<void> {
    const { body, camp, clock } = this.deps
    const items = auditItems(this.state.tasks, this.state.strategy)
    if (items.length === 0) return
    const me = body.position()
    if (!me || distance(me, camp.chest) > AUDIT_REACH) await body.goNear(camp.chest, AUDIT_REACH)
    const counts: Record<string, number> = { ...this.state.chest }
    for (const item of items) counts[item] = await body.readChest(camp.chest, new RegExp(`^${item}$`))
    this.state.chest = counts
    const before = this.state.believed
    const line = `chest audit: ${items.map((item) => `${item} x${counts[item] ?? 0}`).join(', ')}`
    this.state.audits = [...this.state.audits, line].slice(-EVIDENCE_MEMORY)
    this.state.believed = believedLines(this.state.strategy, this.state.chest)
    if (this.state.believed.join('\n') !== before.join('\n')) this.state.lastProgressAt = clock.now()
    this.note(line)
  }

  private detectTrigger(): RevisionTrigger | null {
    const { clock } = this.deps
    const chest = this.state.chest
    for (const m of this.state.strategy?.milestones ?? []) {
      if (m.status === 'done' || m.status === 'failed' || this.state.doneFired.has(m.id)) continue
      if (believedDone(m.doneWhen, chest)) {
        this.state.doneFired = new Set(this.state.doneFired).add(m.id)
        return { reason: `milestone ${m.id} believed reached`, critical: false }
      }
    }
    const urgent = this.state.heard.find(
      (line) =>
        /refus|propose something else|died|dead|lost (our|my) gear/i.test(line) &&
        !this.state.urgentFired.has(line),
    )
    if (urgent) {
      this.state.urgentFired = new Set(this.state.urgentFired).add(urgent)
      return { reason: urgent, critical: true }
    }
    const asking = this.state.heard.find(
      (line) => ASK_FOR_WORK_RE.test(line) && !this.state.askedFired.has(line),
    )
    if (asking) {
      // Consume the ask only when a revision may actually happen: a throttled skip must not swallow
      // it, or the worker's next identical ask would not fire either (#185).
      const trigger: RevisionTrigger = { reason: asking, critical: false }
      if (mayRevise(this.state.lastRevisionAt, clock.now(), trigger, this.limits.minRevisionMs)) {
        this.state.askedFired = new Set(this.state.askedFired).add(asking)
        return trigger
      }
    }
    if (!this.state.stallFired && clock.now() - this.state.lastProgressAt >= this.limits.stallMs) {
      this.state.stallFired = true
      return { reason: 'no believed progress for a long while', critical: false }
    }
    return null
  }

  private async reactToTrigger(): Promise<void> {
    const trigger = this.detectTrigger()
    if (!trigger) return
    if (!mayRevise(this.state.lastRevisionAt, this.deps.clock.now(), trigger, this.limits.minRevisionMs)) {
      this.deps.record('status', { agent: NAME, revision: 'skipped', reason: trigger.reason })
      return
    }
    try {
      await this.writePlan(trigger.reason)
    } catch (err) {
      this.deps.record('error', { agent: NAME, where: 'strategy', message: errorMessage(err) })
    }
  }

  private async review(final: boolean): Promise<CommanderReview> {
    const { llm, record, team } = this.deps
    const situation: ObserveSituation = {
      strategy: this.state.strategy,
      believed: this.state.believed,
      audits: this.state.audits,
      observations: [...this.state.evidence, ...(this.deps.evidence?.() ?? [])],
      heard: this.state.heard,
      beliefs: this.state.beliefs,
      final,
      time: timeSeen(this.deps.body),
    }
    const schema = commanderReviewSchema(team)
    const d = await llm.askJson({
      agent: NAME,
      system: this.system,
      user: commanderObservePrompt(situation),
      parse: (raw) => schema.parse(raw),
      temperature: 0.4,
      maxTokens: 8000,
    })
    this.state.beliefs = d.beliefs
    record('thought', { agent: NAME, text: d.thought })
    record('belief', { agent: NAME, beliefs: d.beliefs, final })
    return d
  }

  private async execute(decision: CommanderDecision): Promise<void> {
    const { body, record } = this.deps
    // An order naming a task re-issues it as a mission packet, so the worker plans it in person.
    const task = decision.task ? this.state.tasks.find((t) => t.id === decision.task) : undefined
    if (!(await this.orderInPerson(decision.agent, decision.say, task))) return
    if (decision.kind === 'reward') {
      const paid = await body.giveToPlayer(decision.agent, EMERALD, Math.min(MAX_REWARD, decision.amount))
      record('incentive', {
        agent: NAME,
        target: decision.agent,
        incentive: 'reward',
        amount: paid,
        item: 'emerald',
      })
    } else if (decision.kind === 'punish') {
      record('incentive', {
        agent: NAME,
        target: decision.agent,
        incentive: 'punish',
        amount: 0,
        item: 'warning/fine',
      })
    }
  }

  /** Reviews and acts; returns the rotation index of the worker the commander chose to watch. */
  private async reviewAndAct(rotation: readonly string[]): Promise<number | null> {
    try {
      const d = await this.review(false)
      for (const decision of d.decisions) await this.execute(decision)
      return d.watch ? rotation.indexOf(d.watch) : null
    } catch (err) {
      this.deps.record('error', { agent: NAME, where: 'review', message: errorMessage(err) })
      return null
    }
  }

  private async finalReview(): Promise<CommanderReview | null> {
    try {
      return await this.review(true)
    } catch (err) {
      this.deps.record('error', { agent: NAME, where: 'final', message: errorMessage(err) })
      return null
    }
  }
}

export function createPlanningCommander(deps: PlanningDeps): PlanningCommander {
  return new PlanningCommanderAgent(deps)
}
