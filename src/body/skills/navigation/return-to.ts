// return_to: walk back to a known place or an explicit position. Place names come from the run's
// world wiring; when no place table is injected, only explicit coordinates work.
import { failed, succeeded, type KnownNames, type SkillResult } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import type { Position } from '../../../runtime/index.js'
import { travelTo, type TravelOut } from './travel.js'

interface PlaceRef {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly dimension?: string
}

/** Optional place table the run wiring can attach to the body context. */
type PlacesContext = BodyContext & {
  readonly places?: Readonly<Record<string, PlaceRef>>
}

export type ReturnToArgs =
  | { readonly place: string }
  | { readonly x: number; readonly y: number; readonly z: number; readonly dimension?: string }

function isPlaceArgs(args: ReturnToArgs): args is { readonly place: string } {
  return 'place' in args
}

function knownPlace(ctx: BodyContext, name: string): PlaceRef | null {
  // The place table is optional until the runner wiring injects it.
  const places = (ctx as PlacesContext).places
  return places?.[name] ?? null
}

/** The place names this body can resolve (the table the run wiring injected, if any). */
export function placeNamesOf(ctx: BodyContext): readonly string[] {
  return Object.keys((ctx as PlacesContext).places ?? {})
}

/**
 * Plan-time form check: a place name must be one the body can resolve. Coordinates always pass. The problem
 * lists the names that would work, or says that none are known so the plan should use x, y, z.
 */
export function checkPlace(names: KnownNames, args: ReturnToArgs): string | null {
  if (!isPlaceArgs(args) || names.places.includes(args.place)) return null
  const accepted =
    names.places.length > 0 ? `known places: ${names.places.join(', ')}` : 'no named places are known'
  return `place "${args.place}" is not a known place (${accepted}); use one of them or give x, y, z`
}

/** Travels to a named place or to explicit coordinates. */
export async function returnTo(ctx: BodyContext, args: ReturnToArgs): Promise<SkillResult<TravelOut>> {
  const target: PlaceRef | null = isPlaceArgs(args)
    ? knownPlace(ctx, args.place)
    : { x: args.x, y: args.y, z: args.z, dimension: args.dimension }
  if (!target) {
    return failed('NO_PATH', `${isPlaceArgs(args) ? args.place : 'target'} is not a known place`, 0)
  }
  const position: Position = { x: target.x, y: target.y, z: target.z }
  const result = await travelTo(ctx, position, { dimension: target.dimension })
  return result.ok ? succeeded(result.out, result.took) : result
}
