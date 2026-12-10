// Piglins attack players who wear no gold armour, so in the Nether one golden piece stays on. This is the
// pure choice of which slot keeps it: the one where gold gives up the fewest armour points.
export interface SlotGold {
  /** Armour points of the golden piece for this slot. */
  readonly goldPoints: number
  /** Armour points of the best non-golden piece owned for this slot (0 when there is none). */
  readonly bestOtherPoints: number
  /** True when the golden piece is already worn. */
  readonly worn: boolean
}

/** The slot index that keeps gold, or undefined when no golden piece is owned. Ties favour a worn piece, then the lowest slot. */
export function pickGoldSlot(slots: readonly (SlotGold | undefined)[]): number | undefined {
  let best: { readonly slot: number; readonly loss: number; readonly worn: boolean } | undefined
  for (const [slot, gold] of slots.entries()) {
    if (!gold) continue
    const loss = Math.max(0, gold.bestOtherPoints - gold.goldPoints)
    const better = !best || loss < best.loss || (loss === best.loss && gold.worn && !best.worn)
    if (better) best = { slot, loss, worn: gold.worn }
  }
  return best?.slot
}
