// Couriers (docs/dragon/02-architecture.md §2.4): an author hands a sealed mission or report to a
// courier in person; the courier delivers it only when it stands within order range of the addressee.
// A courier's persona may alter or drop what it carries, which the addressee cannot see.
import type { SpeechBus, SpeechMessage, SpeechPayload } from '../contracts/index.js'
import type { Clock } from '../runtime/index.js'
import { parsePayload } from './mission-checks.js'
import { payloadLine } from './mission-lines.js'
import { pushBounded } from './mission-queues.js'
import type {
  CourierOutcome,
  CourierTransform,
  HandOffResult,
  PositionLookup,
  SealedItem,
} from './mission-types.js'

export interface CourierPostDeps {
  readonly speech: SpeechBus
  readonly clock: Clock
  readonly positions: PositionLookup
  readonly pouchLimit: number
  readonly transform?: CourierTransform
  /** Called when an item reached its addressee in person. */
  readonly onDelivered: (item: SealedItem, courier: string, message: SpeechMessage) => void
}

/** A sealed payload `from` gives `courier` for `to`; `text` is the line spoken on delivery. */
export interface HandOff {
  readonly from: string
  readonly courier: string
  readonly to: string
  readonly payload: SpeechPayload
  readonly text?: string
}

export interface CourierPost {
  /** The author and the courier must stand within order range. */
  handOff(request: HandOff): HandOffResult
  /** Delivers everything `courier` carries to addressees standing close enough; the rest stays. */
  deliverCarried(courier: string): readonly CourierOutcome[]
  /** What `courier` carries, oldest first. */
  pouch(courier: string): readonly SealedItem[]
}

const HAND_OFF_LINE = (to: string) => `Take this to ${to}.`

function sealed(
  request: HandOff,
  now: number,
): { ok: true; item: SealedItem } | { ok: false; error: string } {
  const parsed = parsePayload(request.payload, request.from, request.to)
  if (!parsed.ok) return parsed
  const text = request.text ?? payloadLine(parsed.payload)
  return {
    ok: true,
    item: { from: request.from, to: request.to, payload: parsed.payload, text, handedAt: now },
  }
}

export function createCourierPost(deps: CourierPostDeps): CourierPost {
  const { speech, positions } = deps
  const transform: CourierTransform = deps.transform ?? ((item) => item)
  let pouches = new Map<string, readonly SealedItem[]>()

  function handOff(request: HandOff): HandOffResult {
    const { from, courier, to } = request
    const made = sealed(request, deps.clock.now())
    if (!made.ok) return { ok: false, reason: 'invalid', error: made.error }
    if (!positions(from) || !positions(courier)) {
      return { ok: false, reason: 'unplaced', error: `${from} or ${courier} is not in the world` }
    }
    if (!speech.canOrder(from, courier)) {
      return { ok: false, reason: 'out_of_range', error: `${courier} is not close enough to take it` }
    }
    const held = pouches.get(courier) ?? []
    if (held.length >= deps.pouchLimit)
      return { ok: false, reason: 'pouch_full', error: `${courier} carries too much` }
    pouches = new Map(pouches).set(courier, pushBounded(held, made.item, deps.pouchLimit).queue)
    return { ok: true, message: speech.say(from, HAND_OFF_LINE(to), { volume: 'whisper', to: courier }) }
  }

  function tryDeliver(courier: string, item: SealedItem): CourierOutcome | null {
    if (!positions(item.to) || !speech.canOrder(courier, item.to)) return null
    const carried = transform(item, courier)
    if (!carried) return { item, result: 'dropped', altered: true }
    const altered = carried !== item
    const message = speech.say(courier, carried.text, {
      volume: 'talk',
      to: carried.to,
      payload: carried.payload,
    })
    if (!message.heardBy.includes(carried.to)) return { item: carried, result: 'rejected', altered }
    deps.onDelivered(carried, courier, message)
    return { item: carried, result: 'delivered', altered }
  }

  function deliverCarried(courier: string): readonly CourierOutcome[] {
    const tried = (pouches.get(courier) ?? []).map((item) => ({ item, outcome: tryDeliver(courier, item) }))
    pouches = new Map(pouches).set(
      courier,
      tried.filter((t) => t.outcome === null).map((t) => t.item),
    )
    return tried.flatMap((t) => (t.outcome ? [t.outcome] : []))
  }

  return Object.freeze({ handOff, deliverCarried, pouch: (courier: string) => pouches.get(courier) ?? [] })
}
