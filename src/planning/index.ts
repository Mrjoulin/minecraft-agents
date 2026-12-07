// Planning: plan form checks (K2) and the plan store — versioned documents rebuilt from run events,
// revisions and diffs (K3).
export { createPlanChecker, type PlanCheck, type PlanError, type PlanErrorCode } from './check-plan.js'
export {
  createPlanStore,
  rebuildStore,
  diffDocs,
  type PlanStore,
  type PlanSnapshot,
  type ApplyResult,
  type SetMeasuredResult,
  type RebuildResult,
  type MeasuredProgress,
  type DocChange,
  type StrategyRevision,
  type WorkerRevision,
  type StoredRevision,
} from './store.js'
