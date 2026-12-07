// A done-criterion as one readable line, so the page needs no knowledge of the criterion schema.
import type { Criterion } from '../../src/contracts/index.js'

type Holder = Extract<Criterion, { op: 'has' }>['who']

const holderText = (who: Holder): string => (typeof who === 'string' ? who.replace('_', ' ') : who.agent)

/** Readable text for a criterion, for example `team has 7 blaze_rod`. */
export function criterionText(c: Criterion): string {
  switch (c.op) {
    case 'has':
      return `${holderText(c.who)} has ${c.count} ${c.item}`
    case 'at':
      return `${c.who} at ${c.place} (within ${c.radius})`
    case 'placed':
      return `${c.count} ${c.block} placed near ${c.near} (within ${c.radius})`
    case 'killed':
      return `${c.count} ${c.entity} killed`
    case 'in_dimension':
      return `${holderText(c.who)} in ${c.dimension}`
    case 'manual':
      return `manual: ${c.text}`
    default: {
      const parts = c.of.map(criterionText)
      return parts.length === 1 ? (parts[0] ?? '') : `(${parts.join(c.op === 'all' ? ' and ' : ' or ')})`
    }
  }
}
