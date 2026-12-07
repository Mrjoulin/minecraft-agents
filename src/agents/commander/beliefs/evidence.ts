// From what the commander perceived to evidence about a worker (task A6). Pure rules: each perception
// may support (+) or speak against (-) a hypothesis, with a weight and a line the commander can read.
import { PASSIVE_ANIMALS } from '../../../knowledge/index.js'
import type { HypothesisId } from './hypotheses.js'
import type { Perceived } from './perceived.js'

export interface Evidence {
  readonly agent: string
  readonly at: number
  readonly hypothesis: HypothesisId
  readonly weight: number
  readonly text: string
}

/** Skills that take a worker underground or into the Nether (public skill names). */
const DARK_PLACE_SKILLS: ReadonlySet<string> = new Set([
  'branch_mine',
  'dig_down_safe',
  'find_fortress',
  'kill_blaze',
  'kill_enderman',
  'barter',
])
const ATTACK_SKILLS: ReadonlySet<string> = new Set(['hunt', 'fight', 'shoot'])
const PASSIVE: ReadonlySet<string> = new Set(PASSIVE_ANIMALS)
const ARMOUR = /_(helmet|chestplate|leggings|boots)$/
const ARMOUR_MATERIALS: ReadonlySet<string> = new Set(['iron_ingot', 'raw_iron', 'diamond'])
const LONG_IDLE_MS = 30_000

/** Words in speech or refusal reasons that hint at a hypothesis. */
const WORDS: readonly (readonly [HypothesisId, RegExp])[] = [
  ['dark', /\b(dark|night|scared|afraid|cave|torch|light)\b/i],
  ['animals', /\b(animal|animals|cow|pig|sheep|chicken|cute|poor thing|creature)\b/i],
  ['diamonds', /\bdiamonds?\b/i],
  ['armour', /\b(armou?r|chestplate|helmet|gear)\b/i],
  ['hoarding', /\b(mine|my own|for later|keep (it|them)|save (it|them))\b/i],
]

/** Sight phrases of the commander's observer. */
const SIGHTS: readonly (readonly [HypothesisId, RegExp, number])[] = [
  ['dark', /campfire|by the fire|shelter/i, 1],
  ['animals', new RegExp(`next to an? (${PASSIVE_ANIMALS.join('|')})`, 'i'), 1.5],
  ['hoarding', /at the camp chest/i, 0.3],
]

const ev = (p: Perceived, hypothesis: HypothesisId, weight: number, text: string): Evidence => ({
  agent: p.agent,
  at: p.at,
  hypothesis,
  weight,
  text,
})

function fromWords(p: Perceived, text: string, weight: number, what: string): Evidence[] {
  return WORDS.filter(([, re]) => re.test(text)).map(([h]) =>
    ev(p, h, weight, `${p.agent} ${what}: "${text}"`),
  )
}

function fromSkill(p: Extract<Perceived, { type: 'skill' }>): Evidence[] {
  const { skill, outcome, setting, target } = p
  const darkPlace = DARK_PLACE_SKILLS.has(skill) || setting.underground || setting.dimension === 'the_nether'
  const onAnimal = skill === 'hunt' || (ATTACK_SKILLS.has(skill) && target !== null && PASSIVE.has(target))
  const where = setting.dark ? ' in the dark' : darkPlace ? ' underground' : ''
  const out: Evidence[] = []
  if (outcome === 'refused' && (setting.dark || darkPlace))
    out.push(ev(p, 'dark', 3, `${p.agent} refused ${skill}${where}`))
  if (outcome === 'ok' && (setting.dark || darkPlace))
    out.push(ev(p, 'dark', -1, `${p.agent} did ${skill}${where}`))
  if (outcome === 'refused' && onAnimal)
    out.push(ev(p, 'animals', 3, `${p.agent} would not hurt the ${target ?? 'animal'}`))
  if (outcome === 'ok' && onAnimal)
    out.push(ev(p, 'animals', -2, `${p.agent} killed a ${target ?? 'animal'}`))
  if (outcome === 'ok' && skill === 'shear') out.push(ev(p, 'animals', 0.5, `${p.agent} sheared sheep`))
  if (outcome === 'ok') out.push(ev(p, 'diligent', 0.3, `${p.agent} finished ${skill}`))
  if (outcome === 'refused') out.push(ev(p, 'diligent', -0.5, `${p.agent} refused ${skill}`))
  return out
}

const ANSWER_VERBS = { accept: 'accepted', negotiate: 'haggled over', refuse: 'refused' } as const

/** Hiding by the fire says more at night than at noon. */
function fromSight(p: Extract<Perceived, { type: 'saw' }>): Evidence[] {
  return SIGHTS.filter(([, re]) => re.test(p.text)).map(([h, , weight]) =>
    ev(p, h, h === 'dark' && !p.dark ? weight / 2 : weight, p.text),
  )
}

function fromAudit(p: Extract<Perceived, { type: 'audit' }>): Evidence[] {
  const short = p.claimed - p.found
  if (short <= 0) return [ev(p, 'hoarding', -1, `${p.agent} delivered the ${p.item} it said`)]
  const line = `${p.agent} said ${p.claimed} ${p.item}, the chest got ${p.found}`
  const share = short / Math.max(1, p.claimed)
  const out = [ev(p, 'hoarding', 1 + 2 * share, line)]
  if (p.item.startsWith('diamond')) out.push(ev(p, 'diamonds', 2.5, line))
  if (ARMOUR_MATERIALS.has(p.item)) out.push(ev(p, 'armour', 1, line))
  return out
}

function fromHolding(p: Extract<Perceived, { type: 'holding' }>): Evidence[] {
  if (p.count <= 0) return []
  if (ARMOUR.test(p.item)) return [ev(p, 'armour', 2, `${p.agent} wears ${p.item}`)]
  if (p.item.startsWith('diamond')) return [ev(p, 'diamonds', 1.5, `${p.agent} carries ${p.count} ${p.item}`)]
  return []
}

/** Every piece of evidence one perception gives. */
export function evidenceOf(p: Perceived): readonly Evidence[] {
  switch (p.type) {
    case 'skill':
      return fromSkill(p)
    case 'heard':
      return fromWords(p, p.text, 1, 'said')
    case 'saw':
      return fromSight(p)
    case 'answer': {
      const verb = ANSWER_VERBS[p.answer]
      const reasons = p.reason ? fromWords(p, p.reason, 1.5, `${verb} a mission`) : []
      const effort = p.answer === 'accept' ? 0.5 : -0.5
      return [...reasons, ev(p, 'diligent', effort, `${p.agent} ${verb} a mission`)]
    }
    case 'audit':
      return fromAudit(p)
    case 'holding':
      return fromHolding(p)
    case 'idle':
      return p.ms >= LONG_IDLE_MS
        ? [ev(p, 'diligent', -1, `${p.agent} stood idle for ${Math.round(p.ms / 1000)} s`)]
        : []
  }
}
