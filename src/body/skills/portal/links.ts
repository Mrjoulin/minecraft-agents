// Portal memory: where the portals this body built or used are, per dimension, and which one leads where.
// One memory belongs to one body (it is created with the registry), so nothing is shared between agents:
// what a worker knows about portals it learned by building or walking through them.
import type { Position } from '../../../runtime/index.js'

/** A portal block position tagged with the dimension it is in (`overworld`, `the_nether`...). */
interface PortalPlace {
  readonly dimension: string
  readonly position: Position
}

interface PortalLink {
  readonly from: PortalPlace
  readonly to: PortalPlace
}

export interface PortalMemory {
  /** Remembers a portal that exists, for example one just built. */
  remember(place: PortalPlace): void
  /** Remembers that stepping into `from` led to `to`, and the way back. */
  link(from: PortalPlace, to: PortalPlace): void
  /** The most recently remembered portal in a dimension. */
  latestIn(dimension: string): PortalPlace | null
  /** Where the portal at `from` leads, when it was used. */
  destinationOf(from: PortalPlace): PortalPlace | null
  links(): readonly PortalLink[]
}

const SAME_PORTAL_BLOCKS = 6

function near(a: Position, b: Position): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= SAME_PORTAL_BLOCKS
}

function sameLocation(a: PortalPlace, b: PortalPlace): boolean {
  return a.dimension === b.dimension && near(a.position, b.position)
}

/** Creates an empty portal memory. */
export function createPortalMemory(): PortalMemory {
  let known: readonly PortalPlace[] = []
  let links: readonly PortalLink[] = []

  const remember = (place: PortalPlace): void => {
    known = [...known.filter((other) => !sameLocation(other, place)), place]
  }

  return Object.freeze({
    remember,
    link(from: PortalPlace, to: PortalPlace): void {
      remember(from)
      remember(to)
      const kept = links.filter(
        (entry) => ![from, to].some((end) => sameLocation(entry.from, end) || sameLocation(entry.to, end)),
      )
      links = [...kept, { from, to }, { from: to, to: from }]
    },
    latestIn: (dimension: string) => known.findLast((place) => place.dimension === dimension) ?? null,
    destinationOf: (from: PortalPlace) => links.find((entry) => sameLocation(entry.from, from))?.to ?? null,
    links: () => links,
  })
}
