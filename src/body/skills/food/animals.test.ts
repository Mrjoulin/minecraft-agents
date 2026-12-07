import { describe, expect, it } from 'vitest'
import {
  BREED_FOOD,
  FOOD_ANIMALS,
  FOOD_DROPS,
  breedsWith,
  foodDrops,
  isFoodAnimal,
  woolPattern,
} from './animals.js'

describe('food animals', () => {
  it('knows the four passive food animals', () => {
    expect(FOOD_ANIMALS).toEqual(['pig', 'cow', 'sheep', 'chicken'])
    expect(isFoodAnimal('cow')).toBe(true)
    expect(isFoodAnimal('zombie')).toBe(false)
  })

  it('maps each animal to its drops', () => {
    expect(foodDrops('cow')).toEqual(['beef', 'leather'])
    expect(foodDrops('sheep')).toEqual(['mutton', 'white_wool'])
    expect(FOOD_DROPS.chicken).toContain('feather')
  })

  it('knows the breeding food', () => {
    expect(BREED_FOOD.cow).toEqual(['wheat'])
    expect(breedsWith('chicken', 'wheat_seeds')).toBe(true)
    expect(breedsWith('cow', 'carrot')).toBe(false)
  })

  it('matches any wool colour', () => {
    expect(woolPattern().test('white_wool')).toBe(true)
    expect(woolPattern().test('red_wool')).toBe(true)
    expect(woolPattern().test('mutton')).toBe(false)
  })
})
