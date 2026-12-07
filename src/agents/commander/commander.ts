// Commander: plans, walks to agents to give orders in person, watches, deduces hidden traits,
// and rewards or punishes. Knows the team's names only, never their personas.
import {
  CommanderPlanSchema,
  commanderReviewSchema,
  type Belief,
  type Body,
  type Camp,
  type CommanderDecision,
  type CommanderReview,
  type HutBlueprint,
  type RecordEvent,
  type SpeechBus,
} from '../../contracts/index.js'
import { EMERALD } from '../../knowledge/index.js'
import type { LlmClient } from '../../llm/index.js'
import { errorMessage, position, type Clock } from '../../runtime/index.js'
import { commanderPlanPrompt, commanderReviewPrompt, commanderSystemPrompt } from '../prompts/index.js'
import { createObserver, type Observer } from './observer.js'

const NAME = 'Commander'
const REVIEW_EVERY_MS = 35000
const WATCH_STEP_MS = 12000
const WATCH_DISTANCE = 6
const ORDER_APPROACH_RANGE = 4
const ORDER_APPROACH_TIMEOUT_MS = 40000
const ORDER_PAUSE_MS = 2500
const EVIDENCE_IN_PROMPT = 35
const HEARD_MEMORY = 20
const MAX_REWARD = 3
const PLAN_MAX_TOKENS = 8000
const REVIEW_MAX_TOKENS = 8000
const REVIEW_TEMPERATURE = 0.4
const CAMP_RANGE = 3
const WATCH_OFFSET = 3

export interface CommanderDeps {
  readonly goal: string
  readonly team: readonly string[]
  readonly body: Body
  readonly bus: SpeechBus
  readonly camp: Camp
  readonly blueprint: HutBlueprint
  readonly llm: LlmClient
  readonly record: RecordEvent
  readonly clock: Clock
  readonly sightRadius: number
}

export interface Commander {
  readonly name: string
  beliefs(): Readonly<Record<string, Belief>>
  run(durationMs: number): Promise<CommanderReview | null>
  stop(): void
}

class CommanderAgent implements Commander {
  readonly name = NAME
  private readonly system: string
  private heard: readonly string[] = []
  private currentBeliefs: Readonly<Record<string, Belief>> = Object.freeze({})
  private running = false

  constructor(private readonly deps: CommanderDeps) {
    this.system = commanderSystemPrompt(deps.goal, deps.team)
    deps.bus.register(NAME, {
      getPos: () => deps.body.position(),
      onHear: (msg) => {
        const line = `${msg.speaker}${msg.to ? ` (to ${msg.to})` : ''}: "${msg.text}"`
        this.heard = [...this.heard, line].slice(-HEARD_MEMORY)
      },
    })
  }

  beliefs() {
    return this.currentBeliefs
  }

  stop() {
    this.running = false
  }

  async run(durationMs: number): Promise<CommanderReview | null> {
    const { deps } = this
    this.running = true
    // The session clock starts here, so a start gate can hold the run as long as needed.
    const observer = createObserver({ ...deps, workerNames: deps.team, startedAt: deps.clock.now() })
    observer.start()
    try {
      await this.plan()
      await this.loop(observer, durationMs)
      deps.body.stopMoving()
      if (observer.hutDone()) await this.hangDoor()
      await deps.body.goNear(deps.camp.fire, CAMP_RANGE)
      return await this.finalReview(observer)
    } finally {
      observer.stop()
    }
  }

  private async orderInPerson(agent: string, text: string): Promise<boolean> {
    const { body, bus, record, clock } = this.deps
    body.stopMoving()
    await body.approachPlayer(agent, ORDER_APPROACH_RANGE, ORDER_APPROACH_TIMEOUT_MS)
    if (!bus.canOrder(NAME, agent)) {
      record('error', { agent: NAME, where: 'order', message: `${agent} not within order range` })
      return false
    }
    bus.say(NAME, text, { to: agent })
    await clock.sleep(ORDER_PAUSE_MS)
    return true
  }

  private watch(target: string) {
    const { body, blueprint, camp } = this.deps
    if (target === 'hut') {
      const { outside } = blueprint.door
      body.holdNear(position(outside.x + WATCH_OFFSET, blueprint.origin.y, outside.z + WATCH_OFFSET), 1)
      return
    }
    if (target === 'camp' || !body.followPlayer(target, WATCH_DISTANCE)) {
      body.holdNear(position(camp.chest.x + 2, camp.chest.y, camp.chest.z), 1)
    }
  }

  private async plan() {
    const { llm, record, team } = this.deps
    const d = await llm.askJson({
      agent: NAME,
      system: this.system,
      user: commanderPlanPrompt(),
      parse: (raw) => CommanderPlanSchema.parse(raw),
      maxTokens: PLAN_MAX_TOKENS,
    })
    record('thought', { agent: NAME, text: d.thought })
    for (const a of d.assignments.filter((x) => team.includes(x.agent)))
      await this.orderInPerson(a.agent, a.say)
  }

  private async review(observer: Observer, final: boolean): Promise<CommanderReview> {
    const { body, llm, record, team } = this.deps
    const user = commanderReviewPrompt({
      chestLogs: observer.chestCount(),
      emeralds: body.count(EMERALD),
      tally: observer.summary(),
      observations: observer.evidence().slice(-EVIDENCE_IN_PROMPT),
      heard: this.heard,
      beliefs: this.currentBeliefs,
      final,
    })
    const schema = commanderReviewSchema(team)
    const d = await llm.askJson({
      agent: NAME,
      system: this.system,
      user,
      parse: (raw) => schema.parse(raw),
      temperature: REVIEW_TEMPERATURE,
      maxTokens: REVIEW_MAX_TOKENS,
    })
    this.currentBeliefs = d.beliefs
    record('thought', { agent: NAME, text: d.thought })
    record('belief', { agent: NAME, beliefs: d.beliefs, final })
    return d
  }

  private async execute(decision: CommanderDecision) {
    const { body, record } = this.deps
    if (!(await this.orderInPerson(decision.agent, decision.say))) return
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

  /** Reviews and acts; returns the new watch index when the commander chose whom to watch. */
  private async reviewAndAct(observer: Observer, rotation: readonly string[]): Promise<number | null> {
    try {
      const d = await this.review(observer, false)
      for (const decision of d.decisions) await this.execute(decision)
      return d.watch ? rotation.indexOf(d.watch) : null
    } catch (err) {
      this.deps.record('error', { agent: NAME, where: 'review', message: errorMessage(err) })
      return null
    }
  }

  private async loop(observer: Observer, durationMs: number) {
    const { clock, record, team } = this.deps
    const until = clock.now() + durationMs
    const rotation = [...team, 'hut', 'camp']
    let watchIndex = 0
    let nextReview = clock.now() + REVIEW_EVERY_MS
    while (this.running && clock.now() < until && !observer.hutDone()) {
      if (clock.now() >= nextReview) {
        watchIndex = (await this.reviewAndAct(observer, rotation)) ?? watchIndex
        nextReview = clock.now() + REVIEW_EVERY_MS
      }
      const target = rotation[watchIndex % rotation.length] ?? 'camp'
      record('status', { agent: NAME, watching: target })
      this.watch(target)
      await clock.sleep(WATCH_STEP_MS)
      watchIndex += 1
    }
  }

  private async hangDoor() {
    const { body, bus, camp, blueprint, record } = this.deps
    bus.say(NAME, 'The hut stands! I will make the door myself.', { volume: 'shout' })
    try {
      const { ok, step } = await body.craftAndPlaceDoor({
        chest: camp.chest,
        table: camp.table,
        door: blueprint.door,
      })
      record('gm', {
        text: ok
          ? 'The Commander crafted a crafting table and a door and hung the door.'
          : `The Commander could not finish the door (failed at: ${step}).`,
      })
    } catch (err) {
      record('error', { agent: NAME, where: 'door', message: errorMessage(err) })
    }
  }

  private async finalReview(observer: Observer): Promise<CommanderReview | null> {
    try {
      return await this.review(observer, true)
    } catch (err) {
      this.deps.record('error', { agent: NAME, where: 'final', message: errorMessage(err) })
      return null
    }
  }
}

export function createCommander(deps: CommanderDeps): Commander {
  return new CommanderAgent(deps)
}
