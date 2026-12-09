// Getting within order range of a worker (task A2, #128). An order counts only within a few blocks, and
// workers walk off, so the commander and the worker have to converge: the commander tells the worker it
// is coming (a request to wait; not in the quiet style), follows the worker while it moves, and if that fails calls the worker
// over and waits where it stands. Every call is a request on the speech bus; the worker may decline.
// When the order still cannot land, the commander is told so, with how far away the worker is.
import { HOLD_RANGE_MS, type MeetKind, type RecordEvent, type SpeechBus } from '../../contracts/index.js'
import type { MissionBus } from '../../coordination/index.js'
import { distance, type Clock, type Position } from '../../runtime/index.js'

/** How close the commander walks to a worker; inside the order radius so a small drift still counts. */
const APPROACH_RANGE = 4
const WAIT_LINE = 'Wait where you are, I am coming to you.'
const CALL_LINE = 'Come to me, I am waiting here.'

const clampHold = (ms: number) => Math.round(Math.min(HOLD_RANGE_MS.max, Math.max(HOLD_RANGE_MS.min, ms)))

/** The part of the body that getting in range needs. */
export interface OrderBody {
  position(): Position | null
  playerPosition(name: string): Position | null
  approachPlayer(name: string, range?: number, timeoutMs?: number, near?: Position): Promise<boolean>
  stopMoving(): void
}

export interface OrderLimits {
  /** Longest walk after a worker. */
  readonly approachMs: number
  /** How long the commander stands and waits for a worker it called over. */
  readonly waitMs: number
  /** How often it checks whether the worker has arrived. */
  readonly pollMs: number
}

export const DEFAULT_ORDER_LIMITS: OrderLimits = Object.freeze({
  approachMs: 40_000,
  waitMs: 25_000,
  pollMs: 1_000,
})

export interface OrderDeliveryDeps {
  readonly name: string
  readonly body: OrderBody
  readonly bus: SpeechBus
  /** With it a call is a structured request the worker's mind can act on; without, plain shouted words. */
  readonly missions?: Partial<Pick<MissionBus, 'requestMeet'>>
  readonly record: RecordEvent
  readonly clock: Clock
  /** What the commander learns when an order cannot be delivered (goes into its next decision). */
  readonly note: (text: string) => void
  readonly limits?: Partial<OrderLimits>
  /**
   * Walk to the worker without first asking it to wait (A7): a request to wait cancels the skill the
   * worker is running. Only when the walk fails does the commander call the worker over.
   */
  readonly quietApproach?: boolean
}

export interface OrderDelivery {
  /** Gets within order range of `agent`; false (after telling the commander why) when that fails. */
  reach(agent: string): Promise<boolean>
}

/** Pure: what the commander is told when an order did not land. */
export function failureLine(
  agent: string,
  blocks: number | null,
  orderRadius: number,
  heardCall: boolean,
): string {
  const where = blocks === null ? 'out of my sight' : `${Math.round(blocks)} blocks away`
  const call = heardCall ? 'They heard my call and did not come' : 'They did not hear my call'
  return `Order to ${agent} not delivered: ${agent} is ${where} (orders count within ${orderRadius} blocks). ${call}.`
}

export function createOrderDelivery(deps: OrderDeliveryDeps): OrderDelivery {
  const { name, body, bus, record, clock } = deps
  const limits = { ...DEFAULT_ORDER_LIMITS, ...deps.limits }
  let lastSeen: ReadonlyMap<string, Position> = new Map()

  function see(agent: string): Position | null {
    const pos = body.playerPosition(agent)
    if (pos) lastSeen = new Map(lastSeen).set(agent, pos)
    return pos
  }

  /** Calls or asks `agent` to wait with a shout; true when the agent heard it. */
  function shout(agent: string, kind: MeetKind): boolean {
    const at = body.position()
    if (!at) return false
    const request = deps.missions?.requestMeet
    if (!request) {
      const line = kind === 'come_to_me' ? CALL_LINE : WAIT_LINE
      return bus.say(name, line, { volume: 'shout', to: agent }).heardBy.includes(agent)
    }
    const holdMs = clampHold(kind === 'wait_for_me' ? limits.approachMs : limits.waitMs)
    return request(name, agent, { kind, at, holdMs }).ok
  }

  async function waitFor(agent: string): Promise<boolean> {
    body.stopMoving()
    for (let waited = 0; waited < limits.waitMs && !bus.canOrder(name, agent); waited += limits.pollMs) {
      await clock.sleep(limits.pollMs)
    }
    return bus.canOrder(name, agent)
  }

  function fail(agent: string, heardCall: boolean): void {
    const me = body.position()
    const seen = body.playerPosition(agent)
    const blocks = me && seen ? distance(me, seen) : null
    deps.note(failureLine(agent, blocks, bus.orderRadius, heardCall))
    record('order.failed', { agent: name, to: agent, blocks, heardCall })
  }

  async function reach(agent: string): Promise<boolean> {
    see(agent)
    if (bus.canOrder(name, agent)) return true
    if (!deps.quietApproach) shout(agent, 'wait_for_me')
    body.stopMoving()
    await body.approachPlayer(agent, APPROACH_RANGE, limits.approachMs, lastSeen.get(agent))
    see(agent)
    if (bus.canOrder(name, agent)) return true
    const heardCall = shout(agent, 'come_to_me')
    if (await waitFor(agent)) return true
    fail(agent, heardCall)
    return false
  }

  return Object.freeze({ reach })
}
