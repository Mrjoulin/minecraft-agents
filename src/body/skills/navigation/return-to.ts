// return_to: walk back to a place the body knows by name (its place table, see ../../places/) or to an
// explicit position. Without a place table only coordinates work.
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

export type ReturnToArgs =
  | { readonly place: string }
  | { readonly x: number; readonly y: number; readonly z: number; readonly dimension?: string }

function isPlaceArgs(args: ReturnToArgs): args is { readonly place: string } {
  return 'place' in args
}

function knownPlace(ctx: BodyContext, name: string): PlaceRef | null {
  return ctx.places?.resolve(name) ?? null
}

/** The place names this body can resolve (its place table, if the wiring gave it one). */
export function placeNamesOf(ctx: BodyContext): readonly string[] {
  return ctx.places?.names() ?? []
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
