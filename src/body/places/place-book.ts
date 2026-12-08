// The place table of one body as a small stateful object: skills resolve names through it, the scanner
// adds what the bot sees, and `onAdded` lets the wiring log each new place. No Mineflayer in here.
import type { PlaceInfo } from '../../contracts/index.js'
import {
  EMPTY_TABLE,
  findPlace,
  withMarked,
  withSighting,
  withSpawn,
  type MarkResult,
  type PlaceTable,
  type Sighting,
  type Spot,
} from './place-table.js'

export interface PlaceBook {
  list(): readonly PlaceInfo[]
  names(): readonly string[]
  resolve(name: string): PlaceInfo | null
  /** Notes where the body joined; only the first call counts. */
  noteSpawn(at: Spot): void
  /** Notes something the body saw; returns the new place, or null when it was known already. */
  noteSighting(seen: Sighting): PlaceInfo | null
  /** Names the given spot (naming it again moves the place). */
  mark(name: string, at: Spot): MarkResult
}

export function createPlaceBook(onAdded: (place: PlaceInfo) => void = () => undefined): PlaceBook {
  let table: PlaceTable = EMPTY_TABLE

  function replace(next: PlaceTable): PlaceInfo | null {
    if (next === table) return null
    const added = next.find((p) => !table.includes(p)) ?? null
    table = next
    if (added) onAdded(added)
    return added
  }

  return Object.freeze({
    list: () => table,
    names: () => table.map((p) => p.name),
    resolve: (name: string) => findPlace(table, name),
    noteSpawn: (at: Spot) => {
      replace(withSpawn(table, at))
    },
    noteSighting: (seen: Sighting) => replace(withSighting(table, seen)),
    mark: (name: string, at: Spot) => {
      const result = withMarked(table, name, at)
      if (result.ok) replace(result.table)
      return result
    },
  })
}
