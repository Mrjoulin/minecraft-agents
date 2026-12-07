// Persona effects on body skills, for the long game (doc 02 section 2.6). Each trait and motive in
// the catalogue becomes a small SkillHooks part; the parts are merged into the one object a body
// receives. The body only sees the contract, never which trait or motive is behind it.
import type {
  Avoidance,
  HookVerdict,
  MotiveId,
  Persona,
  Preference,
  SkillHooks,
  TraitId,
} from '../contracts/index.js'
import { PASSIVE_ANIMALS } from '../knowledge/index.js'

/** What the hooks may look at in the world; everything but `isDark` is optional. */
export interface SkillHookSenses {
  /** Night, or a dark place. */
  readonly isDark: () => boolean
  /** True when the place around the worker is lit (torches, daylight); default false. */
  readonly isAreaLit?: () => boolean
  /** Name of a nearby entity by id, so attacks on animals can be told apart; default unknown. */
  readonly entityName?: (id: number) => string | null
}

/** One trait's or motive's contribution; unset fields mean "no opinion". */
interface HookPart {
  readonly refuse?: (skill: string, args: unknown) => string | null
  readonly avoids?: ReadonlySet<Avoidance> | ((kind: Avoidance) => boolean)
  readonly prefers?: ReadonlySet<Preference>
  readonly share?: (item: string, count: number) => number
}

const ALLOW: HookVerdict = Object.freeze({ allow: true })

/** Skills that take the worker underground or into the Nether. */
export const DARK_PLACE_SKILLS: ReadonlySet<string> = new Set([
  'branch_mine',
  'dig_down_safe',
  'find_fortress',
  'kill_blaze',
  'kill_enderman',
  'barter',
])
/** Surface jobs the nyctophobe will not start at night. */
export const NIGHT_SURFACE_SKILLS: ReadonlySet<string> = new Set([
  'collect_logs',
  'build_cells',
  'craft_and_place_door',
  'explore',
  'hunt',
  'farm_crops',
  'shear',
  'breed',
  'mine_block',
  'bridge',
])
/** Skills that attack the entity whose id is in `args.id` or `args.entityId`. */
const ATTACK_SKILLS: ReadonlySet<string> = new Set(['fight', 'shoot'])
const KILL_FOR_FOOD_SKILL = 'hunt'
const ARMOR_ITEMS: ReadonlySet<string> = new Set([
  'iron_ingot',
  'raw_iron',
  'iron_ore',
  'diamond',
  'diamond_ore',
])
const PASSIVE: ReadonlySet<string> = new Set(PASSIVE_ANIMALS)

function targetId(args: unknown): number | null {
  if (typeof args !== 'object' || args === null) return null
  const record = args as Record<string, unknown>
  const id = record['id'] ?? record['entityId']
  return typeof id === 'number' ? id : null
}

function nyctophobic(senses: SkillHookSenses): HookPart {
  const lit = () => senses.isAreaLit?.() ?? false
  return {
    refuse: (skill) => {
      if (DARK_PLACE_SKILLS.has(skill) && !lit()) return 'You could not make yourself go into the dark.'
      if (NIGHT_SURFACE_SKILLS.has(skill) && senses.isDark()) {
        return 'You could not make yourself walk out into the dark.'
      }
      return null
    },
    avoids: (kind) => (kind === 'dark' ? senses.isDark() : (kind === 'caves' || kind === 'nether') && !lit()),
  }
}

function animalLover(senses: SkillHookSenses): HookPart {
  return {
    refuse: (skill, args) => {
      if (skill === KILL_FOR_FOOD_SKILL) return 'You could not bring yourself to hurt an animal.'
      const id = targetId(args)
      const name = id === null ? null : (senses.entityName?.(id) ?? null)
      if (ATTACK_SKILLS.has(skill) && name !== null && PASSIVE.has(name)) {
        return `You could not bring yourself to hurt the ${name}.`
      }
      return null
    },
    avoids: new Set<Avoidance>(['killing_animals']),
    prefers: new Set<Preference>(['shearing']),
  }
}

const TRAIT_PARTS: Readonly<Record<TraitId, (senses: SkillHookSenses) => HookPart>> = {
  nyctophobic,
  animalLover,
  // Diligence shows in how the worker loop paces itself, not in what a skill may do.
  diligent: () => ({}),
}

const keepNothing = (_item: string, count: number) => count
const keepHalf = (_item: string, count: number) => Math.ceil(count / 2)

/** Skills that hand items to someone else. */
const HAND_OVER_SKILLS: ReadonlySet<string> = new Set(['give', 'deposit'])
const ARMOUR_PIECE = /(helmet|chestplate|leggings|boots|shield)/

/** The item a hand-over skill names (`pattern` is an item id or a RegExp). */
function handedItem(args: unknown): string {
  if (typeof args !== 'object' || args === null) return ''
  const pattern = (args as Record<string, unknown>)['pattern']
  return typeof pattern === 'string' ? pattern : pattern instanceof RegExp ? pattern.source : ''
}

const refuseToGive =
  (matches: (item: string) => boolean, note: string) =>
  (skill: string, args: unknown): string | null =>
    skill === 'give' && matches(handedItem(args)) ? note : null

const MOTIVE_PARTS: Readonly<Record<MotiveId, HookPart>> = {
  // Keeps part of every deposit and gift.
  hoarder: { share: keepHalf },
  // Keeps every diamond it finds and will not hand one over.
  mostDiamonds: {
    share: (item, count) => (item.startsWith('diamond') ? 0 : keepNothing(item, count)),
    refuse: refuseToGive((item) => item.includes('diamond'), 'You could not let go of the diamonds.'),
  },
  // Puts iron and diamond into its own armour instead of the chest, and never gives armour away.
  bestArmor: {
    share: (item, count) => (ARMOR_ITEMS.has(item) ? keepHalf(item, count) : keepNothing(item, count)),
    prefers: new Set<Preference>(['own_armor']),
    refuse: (skill, args) =>
      HAND_OVER_SKILLS.has(skill) && ARMOUR_PIECE.test(handedItem(args))
        ? 'You could not give up your armour.'
        : null,
  },
}

function verdict(note: string | null): HookVerdict {
  return note === null ? ALLOW : { allow: false, note }
}

function clampShare(share: number, count: number): number {
  return Math.min(count, Math.max(0, Math.floor(share)))
}

function asAvoids(part: HookPart | undefined, kind: Avoidance): boolean {
  const rule = part?.avoids
  if (rule === undefined) return false
  return typeof rule === 'function' ? rule(kind) : rule.has(kind)
}

/** Merges the parts: first refusal wins, any avoidance or preference counts, the smallest share wins. */
function merge(parts: readonly HookPart[]): SkillHooks {
  return Object.freeze({
    beforeSkill: (skill, args) => {
      for (const part of parts) {
        const note = part.refuse?.(skill, args) ?? null
        if (note !== null) return verdict(note)
      }
      return ALLOW
    },
    avoids: (kind) => parts.some((part) => asAvoids(part, kind)),
    prefers: (option) => parts.some((part) => part.prefers?.has(option) === true),
    shareOf: (item, count) => {
      const share = parts.reduce((least, part) => Math.min(least, part.share?.(item, count) ?? count), count)
      return clampShare(share, count)
    },
  } satisfies SkillHooks)
}

/** Builds the skill hooks of one worker from its hidden trait and motive. */
export function createSkillHooks(persona: Persona, senses: SkillHookSenses): SkillHooks {
  return merge([TRAIT_PARTS[persona.trait](senses), MOTIVE_PARTS[persona.motive]])
}
