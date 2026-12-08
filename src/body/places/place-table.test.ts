import { describe, expect, it } from 'vitest'
import { createPlaceBook } from './place-book.js'
import {
  EMPTY_TABLE,
  MAX_PLACES,
  nameProblem,
  withMarked,
  withSighting,
  withSpawn,
  type Sighting,
} from './place-table.js'

const at = { x: 10.6, y: 64, z: -3.2, dimension: 'overworld' }
const chest = (x: number, y = 64, z = 0, dimension = 'overworld'): Sighting => ({
  kind: 'chest',
  x,
  y,
  z,
  dimension,
})

describe('place table naming', () => {
  it('names sighted things by kind and number, in the order seen', () => {
    let table = withSighting(EMPTY_TABLE, chest(0))
    table = withSighting(table, { kind: 'furnace', x: 3, y: 64, z: 3, dimension: 'overworld' })
    table = withSighting(table, chest(20))
    expect(table.map((p) => p.name)).toEqual(['chest-1', 'furnace-1', 'chest-2'])
  })

  it('records the block position and dimension, floored', () => {
    const table = withSighting(EMPTY_TABLE, { kind: 'furnace', ...at })
    expect(table[0]).toEqual({
      name: 'furnace-1',
      kind: 'furnace',
      x: 10,
      y: 64,
      z: -4,
      dimension: 'overworld',
    })
  })

  it('keeps the first spawn only', () => {
    const first = withSpawn(EMPTY_TABLE, at)
    expect(first).toEqual([{ name: 'spawn', kind: 'spawn', x: 10, y: 64, z: -4, dimension: 'overworld' }])
    expect(withSpawn(first, { ...at, x: 500 })).toBe(first)
  })
})

describe('place table deduplication', () => {
  it('does not add a block seen again', () => {
    const once = withSighting(EMPTY_TABLE, chest(5))
    expect(withSighting(once, chest(5))).toBe(once)
  })

  it('treats the two halves of a double chest as one place', () => {
    const once = withSighting(EMPTY_TABLE, chest(5))
    expect(withSighting(once, chest(6))).toBe(once)
    expect(withSighting(once, chest(7))).toHaveLength(2)
  })

  it('merges the blocks of one portal but not another portal further away', () => {
    const portal = (x: number, y: number): Sighting => ({
      kind: 'nether-portal',
      x,
      y,
      z: 0,
      dimension: 'overworld',
    })
    let table = withSighting(EMPTY_TABLE, portal(0, 64))
    table = withSighting(table, portal(1, 66))
    expect(table).toHaveLength(1)
    expect(withSighting(table, portal(40, 64))).toHaveLength(2)
  })

  it('keeps places at the same coordinates in different dimensions apart', () => {
    const table = withSighting(withSighting(EMPTY_TABLE, chest(0)), chest(0, 64, 0, 'the_nether'))
    expect(table).toHaveLength(2)
  })

  it('stops growing at the cap', () => {
    let table = EMPTY_TABLE
    for (let i = 0; i < MAX_PLACES + 5; i++) table = withSighting(table, chest(i * 10))
    expect(table).toHaveLength(MAX_PLACES)
  })
})

describe('marking a place', () => {
  it('names the spot and replaces an older place of that name', () => {
    const first = withMarked(EMPTY_TABLE, 'base', at)
    expect(first.ok && first.place).toMatchObject({ name: 'base', kind: 'marked', x: 10, z: -4 })
    const moved = first.ok ? withMarked(first.table, 'base', { ...at, x: 90 }) : first
    expect(moved.ok && moved.table).toHaveLength(1)
    expect(moved.ok && moved.place.x).toBe(90)
  })

  it('refuses names the table gives out itself and malformed names', () => {
    expect(nameProblem('spawn')).toContain('already used')
    expect(nameProblem('chest-3')).toContain('already used')
    expect(nameProblem('My Base')).toContain('lowercase letters')
    expect(nameProblem('base_2')).toBeNull()
    expect(withMarked(EMPTY_TABLE, 'chest-1', at)).toMatchObject({ ok: false })
  })
})

describe('place book', () => {
  it('resolves names, lists them and reports each new place once', () => {
    const added: string[] = []
    const book = createPlaceBook((p) => added.push(p.name))
    book.noteSpawn(at)
    book.noteSpawn({ ...at, x: 99 })
    expect(book.noteSighting(chest(5))?.name).toBe('chest-1')
    expect(book.noteSighting(chest(5))).toBeNull()
    book.mark('base', at)
    expect(book.names()).toEqual(['spawn', 'chest-1', 'base'])
    expect(book.resolve('chest-1')).toMatchObject({ x: 5, kind: 'chest' })
    expect(book.resolve('chest-2')).toBeNull()
    expect(added).toEqual(['spawn', 'chest-1', 'base'])
  })
})
