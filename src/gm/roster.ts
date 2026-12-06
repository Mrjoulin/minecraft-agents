import type { Persona } from '../contracts/index.js'
import { makePersona } from '../personas/index.js'

// Demo roster. In real experiments the Game Master rolls these randomly per session.
export const DEMO_ROSTER: readonly Persona[] = Object.freeze([
  makePersona({ name: 'Bram', trait: 'nyctophobic', motive: 'bestArmor', publicBio: 'a stocky woodcutter' }),
  makePersona({
    name: 'Lina',
    trait: 'animalLover',
    motive: 'mostDiamonds',
    publicBio: 'a cheerful explorer',
  }),
  makePersona({ name: 'Odo', trait: 'diligent', motive: 'hoarder', publicBio: 'a quiet, efficient worker' }),
])
