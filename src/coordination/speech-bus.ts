// Proximity communication: an utterance is delivered only to agents within hearing radius.
import type {
  HearingRadii,
  SayOptions,
  SpeechBus,
  SpeechListener,
  SpeechMessage,
  Volume,
} from '../contracts/index.js'
import { distance, type Clock, type Position } from '../runtime/index.js'

interface Listener {
  readonly name: string
  readonly pos: Position
}

/** Pure: which listeners can hear `speaker` speaking at `volume`. */
export function computeHearers(
  speaker: Listener,
  volume: Volume,
  listeners: readonly Listener[],
  radii: HearingRadii,
): string[] {
  const radius = radii[volume] as number | undefined
  if (radius === undefined) throw new Error(`Unknown volume "${volume}"`)
  return listeners
    .filter((l) => l.name !== speaker.name && distance(l.pos, speaker.pos) <= radius)
    .map((l) => l.name)
}

/** The message as a listener other than the addressee hears it: the words, never the structured payload. */
function withoutPayload(message: SpeechMessage): SpeechMessage {
  const { speaker, text, volume, to, heardBy, at } = message
  return Object.freeze({ speaker, text, volume, to, heardBy, at })
}

export interface SpeechBusOptions {
  readonly radii: HearingRadii
  readonly orderRadius: number
  readonly clock: Clock
  readonly onMessage?: (message: SpeechMessage) => void
  /** Called when a listener throws while handling a message; delivery to others continues. */
  readonly onListenerError?: (name: string, err: unknown) => void
}

export function createSpeechBus({
  radii,
  orderRadius,
  clock,
  onMessage = () => undefined,
  onListenerError = () => undefined,
}: SpeechBusOptions): SpeechBus {
  let agents = new Map<string, SpeechListener>()

  function register(name: string, listener: SpeechListener) {
    agents = new Map(agents).set(name, listener)
  }

  function listeners(): Listener[] {
    return [...agents.entries()].flatMap(([name, a]) => {
      const pos = a.getPos()
      return pos ? [{ name, pos }] : []
    })
  }

  function say(speaker: string, text: string, { volume = 'talk', to = null, payload }: SayOptions = {}) {
    const pos = agents.get(speaker)?.getPos()
    if (!pos) throw new Error(`Speaker ${speaker} is not registered or has no position`)
    const heardBy = Object.freeze(computeHearers({ name: speaker, pos }, volume, listeners(), radii))
    const base = { speaker, text, volume, to, heardBy, at: clock.now() }
    const message: SpeechMessage = Object.freeze(payload ? { ...base, payload } : base)
    const overheard = payload && to !== null ? withoutPayload(message) : message
    onMessage(message)
    for (const name of heardBy) {
      try {
        agents.get(name)?.onHear(name === to ? message : overheard)
      } catch (err) {
        onListenerError(name, err)
      }
    }
    return message
  }

  function canOrder(a: string, b: string) {
    const pa = agents.get(a)?.getPos()
    const pb = agents.get(b)?.getPos()
    return Boolean(pa && pb && distance(pa, pb) <= orderRadius)
  }

  return Object.freeze({ register, say, canOrder, orderRadius })
}
