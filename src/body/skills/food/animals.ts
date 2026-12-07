// Food and wool facts: which animals are food, what they drop, and what makes them breed. Facts
// only; the agent chooses what to do with them.
export const FOOD_ANIMALS = ['pig', 'cow', 'sheep', 'chicken'] as const
export type FoodAnimal = (typeof FOOD_ANIMALS)[number]

export const FOOD_DROPS: Readonly<Record<FoodAnimal, readonly string[]>> = Object.freeze({
  pig: ['porkchop'],
  cow: ['beef', 'leather'],
  sheep: ['mutton', 'white_wool'],
  chicken: ['chicken', 'feather'],
})

export const BREED_FOOD: Readonly<Record<FoodAnimal, readonly string[]>> = Object.freeze({
  pig: ['carrot', 'potato', 'beetroot'],
  cow: ['wheat'],
  sheep: ['wheat'],
  chicken: ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds'],
})

const FOOD_ANIMAL_SET: ReadonlySet<string> = new Set(FOOD_ANIMALS)

export function isFoodAnimal(name: string): name is FoodAnimal {
  return FOOD_ANIMAL_SET.has(name)
}

export function breedsWith(animal: FoodAnimal, itemName: string): boolean {
  return BREED_FOOD[animal].includes(itemName)
}

export function foodDrops(animal: FoodAnimal): readonly string[] {
  return FOOD_DROPS[animal]
}

export function woolPattern(): RegExp {
  return /_wool$/
}
