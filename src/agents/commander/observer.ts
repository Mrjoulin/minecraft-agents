// Commander's eyes: turns what is *visible* (within sight radius) into textual evidence.
// It never reads other agents' personas or internal state.
import {
  HUT_SECTIONS,
  type BlockChange,
  type Body,
  type Camp,
  type HutBlueprint,
  type HutProgress,
  type RecordEvent,
} from '../../contracts/index.js'
import {
  LOGS,
  PASSIVE_ANIMALS,
  PLANKS,
  describeProgress,
  hutProgress,
  isHutComplete,
} from '../../knowledge/index.js'
import { distance, errorMessage, offset, type Clock, type Position } from '../../runtime/index.js'
import { describeSighting, isNoteworthy } from './sightings.js'

const SAMPLE_MS = 1000
const AUDIT_EVERY_MS = 8000
const MAX_EVIDENCE = 60
const CHOP_NOTE_EVERY = 3
const PLACE_NOTE_EVERY = 5
const NEAR_FIRE = 5
const NEAR_CHEST = 3
const NEAR_ANIMAL = 3.5
const AUDIT_REACH = 4
const MOVING_THRESHOLD = 0.5
const ATTRIBUTION_RADIUS = 5.5

export interface ObserverDeps {
  readonly body: Body
  readonly workerNames: readonly string[]
  readonly camp: Camp
  readonly blueprint: HutBlueprint
  readonly record: RecordEvent
  readonly clock: Clock
  readonly sightRadius: number
  readonly startedAt: number
}

export interface Observer {
  start(): void
  stop(): void
  summary(): string
  hutDone(): boolean
  evidence(): readonly string[]
  chestCount(): number
}

const counter = (names: readonly string[]) => new Map(names.map((n) => [n, 0]))

function bump(seen: ReadonlyMap<string, number>, name: string): [Map<string, number>, number] {
  const total = (seen.get(name) ?? 0) + 1
  return [new Map(seen).set(name, total), total]
}

class CommanderObserver implements Observer {
  private notes: readonly string[] = []
  private lastActivity = new Map<string, string>()
  private seenMined: ReadonlyMap<string, number>
  private seenPlaced: ReadonlyMap<string, number>
  private attributed: ReadonlyMap<string, number>
  private progress: HutProgress
  private nearChestSinceAudit = new Set<string>()
  private lastAudit = { at: 0, count: 0 }
  private lastPos = new Map<string, Position>()
  private darkNoted = false
  private timer: NodeJS.Timeout | undefined
  private unsubscribe: (() => void) | undefined

  constructor(private readonly deps: ObserverDeps) {
    this.seenMined = counter(deps.workerNames)
    this.seenPlaced = counter(deps.workerNames)
    this.attributed = counter(deps.workerNames)
    this.progress = hutProgress(deps.blueprint, () => false)
  }

  start() {
    this.unsubscribe = this.deps.body.onBlockChange((change) => {
      this.onBlockChange(change)
    })
    this.timer = setInterval(() => {
      this.sample()
    }, SAMPLE_MS)
  }

  stop() {
    clearInterval(this.timer)
    this.unsubscribe?.()
  }

  hutDone() {
    return isHutComplete(this.progress)
  }

  evidence() {
    return this.notes
  }

  chestCount() {
    return this.lastAudit.count
  }

  /** Compact per-worker tally that goes into every review prompt. */
  summary() {
    const lines = this.deps.workerNames.map(
      (n) =>
        `${n}: seen chopping ${this.seenMined.get(n) ?? 0} logs; seen placing ${this.seenPlaced.get(n) ?? 0} hut blocks; ` +
        `chest deliveries surely by ${n}: ${this.attributed.get(n) ?? 0}; last seen ${this.lastActivity.get(n) ?? 'never'}`,
    )
    return [...lines, `Hut (last time I looked): ${describeProgress(this.progress)}`].join('\n')
  }

  private note(text: string) {
    const { clock, record, body, startedAt } = this.deps
    this.notes = [...this.notes, `[${Math.round((clock.now() - startedAt) / 1000)}s] ${text}`].slice(
      -MAX_EVIDENCE,
    )
    record('observation', { agent: body.name, text })
  }

  private visibleWorker(name: string): Position | null {
    const me = this.deps.body.position()
    const pos = this.deps.body.playerPosition(name)
    return me && pos && distance(pos, me) <= this.deps.sightRadius ? pos : null
  }

  private sampleWorker(name: string) {
    const { body, camp } = this.deps
    const pos = this.visibleWorker(name)
    if (!pos) return
    const prev = this.lastPos.get(name)
    this.lastPos = new Map(this.lastPos).set(name, pos)
    const activity = describeSighting({
      nearFire: distance(pos, camp.fire) < NEAR_FIRE,
      nearChest: distance(pos, camp.chest) < NEAR_CHEST,
      nearAnimal: body.nearestEntity(PASSIVE_ANIMALS, NEAR_ANIMAL, pos)?.name ?? null,
      moving: prev ? distance(prev, pos) > MOVING_THRESHOLD : false,
    })
    if (distance(pos, camp.chest) < NEAR_CHEST)
      this.nearChestSinceAudit = new Set(this.nearChestSinceAudit).add(name)
    if (this.lastActivity.get(name) === activity) return
    this.lastActivity = new Map(this.lastActivity).set(name, activity)
    if (isNoteworthy(activity)) this.note(`I see ${name} ${activity}${body.isDark() ? ' (at night)' : ''}.`)
  }

  private updateHut() {
    const { body, blueprint, record, sightRadius } = this.deps
    const me = body.position()
    if (!me || distance(me, blueprint.origin) > sightRadius) return
    const next = hutProgress(blueprint, (p) => body.isBuilt(p))
    const before = this.progress
    const finished = HUT_SECTIONS.filter(
      (s) => next[s].built === next[s].total && before[s].built < before[s].total,
    )
    const changed = HUT_SECTIONS.some((s) => next[s].built !== before[s].built)
    this.progress = next
    if (changed) record('hut', { progress: next })
    finished.forEach((s) => {
      this.note(`The hut's ${s.replace('_', ' ')} is finished.`)
    })
  }

  private async maybeAudit() {
    const { body, camp, clock } = this.deps
    const me = body.position()
    if (!me || distance(me, camp.chest) > AUDIT_REACH) return
    if (clock.now() - this.lastAudit.at < AUDIT_EVERY_MS) return
    const count = await body.readChest(camp.chest, LOGS)
    const delta = count - this.lastAudit.count
    const visitors = [...this.nearChestSinceAudit]
    this.lastAudit = { at: clock.now(), count }
    this.nearChestSinceAudit = new Set()
    if (delta === 0) return
    const single = visitors.length === 1 ? visitors[0] : undefined
    if (single && delta > 0) {
      this.attributed = new Map(this.attributed).set(single, (this.attributed.get(single) ?? 0) + delta)
    }
    this.note(
      `Chest audit: ${count} logs in the camp chest (${delta > 0 ? '+' : ''}${delta} since last audit). ` +
        `Seen at the chest since then: ${visitors.join(', ') || 'nobody I saw'}` +
        `${single ? ` → those ${delta} logs were delivered by ${single}` : ''}.`,
    )
  }

  private sample() {
    if (!this.darkNoted && this.deps.body.isDark()) {
      this.darkNoted = true
      this.note('Night has fallen; it is dark outside the camp.')
    }
    this.deps.workerNames.forEach((n) => {
      this.sampleWorker(n)
    })
    this.updateHut()
    this.maybeAudit().catch((err: unknown) => {
      this.deps.record('error', { agent: this.deps.body.name, where: 'audit', message: errorMessage(err) })
    })
  }

  private nearestVisibleWorker(pos: Position): string | undefined {
    const center = offset(pos, 0.5, 0.5, 0.5)
    return this.deps.workerNames
      .flatMap((n) => {
        const p = this.visibleWorker(n)
        return p && distance(p, center) < ATTRIBUTION_RADIUS ? [{ n, d: distance(p, center) }] : []
      })
      .sort((a, b) => a.d - b.d)[0]?.n
  }

  private onBlockChange(change: BlockChange) {
    const placedPlank = change.oldName === 'air' && PLANKS.test(change.newName ?? '')
    const choppedLog = change.oldName !== null && LOGS.test(change.oldName) && change.newName === 'air'
    if (!placedPlank && !choppedLog) return
    const who = this.nearestVisibleWorker(change.position)
    if (!who) return
    if (placedPlank) {
      const [next, total] = bump(this.seenPlaced, who)
      this.seenPlaced = next
      if (total === 1 || total % PLACE_NOTE_EVERY === 0)
        this.note(`I saw ${who} placing planks on the hut (seen so far: ${total}).`)
      return
    }
    const [next, total] = bump(this.seenMined, who)
    this.seenMined = next
    if (total === 1 || total % CHOP_NOTE_EVERY === 0)
      this.note(`I saw ${who} chopping logs (seen so far: ${total}).`)
  }
}

export function createObserver(deps: ObserverDeps): Observer {
  return new CommanderObserver(deps)
}
