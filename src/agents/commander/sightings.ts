export interface Sighting {
  readonly nearFire: boolean
  readonly nearChest: boolean
  readonly nearAnimal: string | null
  readonly moving: boolean
}

const MOVING = 'moving around'
const STILL = 'standing still'

/** Pure: one short phrase for what a worker seems to be doing. */
export function describeSighting({ nearFire, nearAnimal, nearChest, moving }: Sighting): string {
  if (nearAnimal) return `standing next to a ${nearAnimal}`
  if (nearChest) return 'at the camp chest'
  if (nearFire) return 'standing by the campfire'
  return moving ? MOVING : STILL
}

/** Moving around and standing still are too common to be worth a note. */
export function isNoteworthy(activity: string): boolean {
  return activity !== MOVING && activity !== STILL
}
