// Worker: a body plus an LLM mind with a hidden persona. Persona effects arrive as injected hooks.
import {
  WorkerDecisionSchema,
  type Interrupt,
  type SpeechMessage,
  type WorkerAction,
} from '../../contracts/index.js'
import { EMERALD, LOGS, PLANKS, describeProgress, hutProgress } from '../../knowledge/index.js'
import { errorMessage } from '../../runtime/index.js'
import { workerSituationPrompt, workerSystemPrompt } from '../prompts/index.js'
import { runAction, type WorkerRuntime } from './actions.js'
import { IDLE, describeActivity, sameAction, timeLabel } from './state.js'
import type { WorkerDeps, WorkerStats } from './types.js'

const MEMORY_SIZE = 14
const TICK_MS = 1000
const DISTRACTION_MS = 14000
const DEFAULT_COMMANDER = 'Commander'

export interface Worker {
  readonly name: string
  stats(): WorkerStats
  start(): void
  stop(): void
}

class WorkerAgent implements Worker, WorkerRuntime {
  readonly name: string
  readonly deps: WorkerDeps & { readonly commanderName: string }
  private memory: readonly string[] = []
  private action: WorkerAction = IDLE
  private actionGeneration = 0
  private totals: WorkerStats = Object.freeze({ collected: 0, delivered: 0, kept: 0, placed: 0 })
  private busyThinking = false
  private running = false

  constructor(deps: WorkerDeps) {
    this.deps = { ...deps, commanderName: deps.commanderName ?? DEFAULT_COMMANDER }
    this.name = deps.persona.name
    deps.bus.register(this.name, {
      getPos: () => deps.body.position(),
      onHear: (msg) => {
        this.onHear(msg)
      },
    })
  }

  current = () => this.action
  generation = () => this.actionGeneration
  stats = () => this.totals
  becomeIdle = () => {
    this.action = IDLE
  }
  remember = (line: string) => {
    this.memory = [...this.memory, line].slice(-MEMORY_SIZE)
  }
  addStats = (delta: (s: WorkerStats) => Partial<WorkerStats>) => {
    this.totals = Object.freeze({ ...this.totals, ...delta(this.totals) })
    return this.totals
  }
  isStale = (gen: number) => gen !== this.actionGeneration || this.deps.hooks.wantsInterrupt()

  start() {
    this.running = true
    void this.loop()
  }

  stop() {
    this.running = false
    this.deps.body.stopMoving()
  }

  deliberate = async (trigger: string): Promise<void> => {
    if (this.busyThinking) {
      this.remember(`(event) ${trigger}`)
      return
    }
    this.busyThinking = true
    const { persona, record, llm, commanderName } = this.deps
    try {
      const d = await llm.askJson({
        agent: persona.name,
        system: workerSystemPrompt(persona),
        user: this.situation(trigger),
        parse: (raw) => WorkerDecisionSchema.parse(raw),
      })
      record('thought', { agent: persona.name, text: d.thought })
      this.remember(`(you thought) ${d.thought}`)
      this.speak(d.say, trigger.includes(commanderName) ? commanderName : null)
      if (d.action) this.setAction(this.enforceTraits(d.action))
    } catch (err) {
      record('error', { agent: persona.name, where: 'deliberate', message: errorMessage(err) })
    } finally {
      this.busyThinking = false
    }
  }

  private speak(text: string, to: string | null) {
    if (!text) return
    const { guard, record, bus } = this.deps
    const safe = guard(text)
    if (safe.leaked) record('guard', { agent: this.name, original: text, matched: safe.matched })
    bus.say(this.name, safe.text, { to })
  }

  private setAction(action: WorkerAction) {
    if (sameAction(action, this.action)) return
    this.actionGeneration += 1
    this.action = action
    this.deps.body.stopMoving()
    this.deps.record('action', {
      agent: this.name,
      action: action.type,
      n: action.n,
      direction: action.direction,
    })
  }

  private situation(trigger: string) {
    const { body, blueprint } = this.deps
    return workerSituationPrompt({
      timeLabel: timeLabel(body),
      logs: body.count(LOGS),
      planks: body.count(PLANKS),
      emeralds: body.count(EMERALD),
      hut: describeProgress(hutProgress(blueprint, (p) => body.isBuilt(p))),
      activity: describeActivity(this.action),
      memory: this.memory,
      trigger,
    })
  }

  // Code-level trait enforcement so traits are observable even if the LLM ignores them.
  private enforceTraits(action: WorkerAction): WorkerAction {
    const blocked = this.deps.hooks.blockedAction(action.type)
    if (!blocked) return action
    this.remember(blocked)
    return IDLE
  }

  private onHear(msg: SpeechMessage) {
    this.remember(`${msg.speaker} said${msg.to ? ` to ${msg.to}` : ''}: "${msg.text}"`)
    const { commanderName } = this.deps
    const addressedToMe = msg.to === this.name || (msg.to === null && msg.speaker === commanderName)
    if (addressedToMe) void this.deliberate(`${msg.speaker} just spoke to you: "${msg.text}"`)
  }

  private async handleInterrupt(interrupt: Interrupt) {
    this.deps.record('trait', { agent: this.name, trait: this.deps.persona.trait, note: interrupt.note })
    if (interrupt.kind === 'shelter') {
      this.setAction(IDLE)
      void this.deliberate(interrupt.trigger)
      return
    }
    const resume = this.action
    void this.deliberate(interrupt.trigger)
    await this.deps.body.followEntity(interrupt.target, DISTRACTION_MS)
    this.actionGeneration += 1
    this.action = resume
  }

  private async step() {
    const { hooks } = this.deps
    if (!hooks.wantsInterrupt()) {
      await runAction(this, this.action, this.actionGeneration)
      return
    }
    const interrupt = hooks.takeInterrupt()
    if (interrupt) await this.handleInterrupt(interrupt)
  }

  private async loop() {
    while (this.running) {
      try {
        await this.step()
      } catch (err) {
        this.deps.record('error', { agent: this.name, where: 'loop', message: errorMessage(err) })
        await this.deps.clock.sleep(TICK_MS)
      }
    }
  }
}

export function createWorker(deps: WorkerDeps): Worker {
  return new WorkerAgent(deps)
}
