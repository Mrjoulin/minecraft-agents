// Who the workers of a team run are (Game Master side): the scenario's persona mode decides whether each
// worker gets a hidden trait and motive, and which. Agents only ever receive their own persona.
import { MOTIVE_IDS, TRAIT_IDS, type Persona, type PERSONA_MODES } from '../../src/contracts/index.js'
import { DEMO_ROSTER } from '../../src/gm/index.js'
import { makePersona } from '../../src/personas/index.js'

type PersonaMode = (typeof PERSONA_MODES)[number]

const BIO = 'a worker on the team'

/** One persona per worker: `demo` uses the fixed demo roster where it has the name, `random` draws, `none` gives none. */
export function pickPersonas(
  mode: PersonaMode,
  workers: readonly string[],
  random: () => number,
): ReadonlyMap<string, Persona | null> {
  const draw = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length) % items.length] as T
  const randomPersona = (name: string) =>
    makePersona({ name, trait: draw(TRAIT_IDS), motive: draw(MOTIVE_IDS), publicBio: BIO })
  return new Map(
    workers.map((name) => {
      if (mode === 'none') return [name, null] as const
      const demo = mode === 'demo' ? DEMO_ROSTER.find((p) => p.name === name) : undefined
      return [name, demo ?? randomPersona(name)] as const
    }),
  )
}
