// Which ablation axes the team runs can apply yet (E4). A condition changes setup only; but variants
// register no overrides today (`sim/variants.ts`) and nothing reads them, so a real run under a condition
// that differs from the baseline would silently play the baseline. Such conditions are refused instead.
import { BASELINE, type Condition } from './conditions.js'

const AXES = ['personas', 'factTools', 'commanderModel', 'workers', 'revisionLimits'] as const

/** The axes on which `condition` differs from the baseline and that no team wiring applies yet. */
export function unwiredAxes(condition: Condition): readonly string[] {
  return AXES.filter((axis) => condition[axis] !== BASELINE[axis])
}
