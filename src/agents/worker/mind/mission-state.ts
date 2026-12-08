// Pure state of a worker's current mission (task A3): the step plan it wrote, which step runs, and the
// plan and status-report documents derived from it. Every transition returns a new state.
import type {
  MissionPacket,
  PlannedStep,
  StatusReport,
  TaskStatus,
  WorkerPlan,
} from '../../../contracts/index.js'

export type StepState = PlannedStep & { readonly status: 'todo' | 'running' | 'done' | 'failed' | 'skipped' }

export interface MissionState {
  readonly packet: MissionPacket
  readonly version: number
  readonly steps: readonly StepState[]
  readonly status: TaskStatus
  readonly replans: number
  readonly blockers: readonly string[]
  readonly revisionReason: string | null
}

const MAX_NOTE = 300
const clip = (text: string) => (text.length > MAX_NOTE ? `${text.slice(0, MAX_NOTE - 1)}…` : text)

export function startMission(packet: MissionPacket, steps: readonly PlannedStep[]): MissionState {
  return {
    packet,
    version: 1,
    steps: steps.map((s) => ({ ...s, status: 'todo' })),
    status: 'running',
    replans: 0,
    blockers: [],
    revisionReason: null,
  }
}

/** Index of the step to run next, or -1 when no step is left to start. */
export function nextStep(state: MissionState): number {
  return state.steps.findIndex((s) => s.status === 'todo')
}

export function markStep(state: MissionState, index: number, status: StepState['status']): MissionState {
  return { ...state, steps: state.steps.map((s, i) => (i === index ? { ...s, status } : s)) }
}

/** Keeps the finished steps and replaces the rest with a new plan; `reason` is the revision reason. */
export function replan(state: MissionState, steps: readonly PlannedStep[], reason: string): MissionState {
  const kept = state.steps.filter((s) => s.status === 'done')
  return {
    ...state,
    version: state.version + 1,
    steps: [...kept, ...steps.map((s): StepState => ({ ...s, status: 'todo' }))],
    replans: state.replans + 1,
    revisionReason: clip(reason),
  }
}

export function withStatus(
  state: MissionState,
  status: TaskStatus,
  blockers: readonly string[] = [],
): MissionState {
  return { ...state, status, blockers: blockers.map(clip) }
}

/**
 * The next round of a standing mission: fresh steps replace the old ones (nothing is kept, the round is
 * over), the version grows and the re-plan counter starts again, because the previous round is done.
 */
export function nextRound(state: MissionState, steps: readonly PlannedStep[], reason: string): MissionState {
  return {
    ...state,
    version: state.version + 1,
    steps: steps.map((s): StepState => ({ ...s, status: 'todo' })),
    status: 'running',
    replans: 0,
    blockers: [],
    revisionReason: clip(reason),
  }
}

/** The worker plan document (plan.worker events and the Plan view). */
export function workerPlanOf(state: MissionState, at: string): WorkerPlan {
  const steps = state.steps.length > 0 ? state.steps : [{ do: 'decide what to do', status: 'todo' as const }]
  return {
    task: state.packet.task.id,
    version: state.version,
    steps: steps.map((s) => ({ do: clip(s.do), status: s.status })),
    blockers: [...state.blockers],
    eta: null,
    revision: state.revisionReason ? { reason: state.revisionReason, at } : null,
  }
}

/** A structured status report on the mission as the worker sees it (reported, never measured progress). */
export function statusReportOf(state: MissionState, needs: readonly string[] = []): StatusReport {
  const done = state.steps.filter((s) => s.status === 'done').length
  const current = state.steps[nextStep(state)]
  const progress = current
    ? `${done} of ${state.steps.length} steps done; now: ${current.do}`
    : `${done} of ${state.steps.length} steps done`
  return {
    task: state.packet.task.id,
    status: state.status,
    progress: clip(progress),
    blockers: [...state.blockers],
    needs: needs.map(clip),
    eta: null,
    planChanged: state.revisionReason,
  }
}

/** The plan as lines for the worker's own prompt. */
export function planLines(state: MissionState): readonly string[] {
  return state.steps.map((s, i) => `${i + 1}. [${s.status}] ${s.do} (${s.skill} ${JSON.stringify(s.args)})`)
}
