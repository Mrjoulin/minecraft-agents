import type { Body, WorkerAction } from '../../contracts/index.js'

// Sunset starts before full darkness; the worker notices it in its situation line.
const SUNSET_TICKS = 11500

export const IDLE: WorkerAction = Object.freeze({
  type: 'wait_at_camp',
  n: 0,
  direction: 'any',
  section: null,
})

export function sameAction(a: WorkerAction, b: WorkerAction): boolean {
  return a.type === b.type && a.n === b.n && a.direction === b.direction && a.section === b.section
}

export function timeLabel(body: Pick<Body, 'isDark' | 'timeOfDay'>): string {
  if (body.isDark()) return 'night (dark)'
  return body.timeOfDay() > SUNSET_TICKS ? 'sunset' : 'day'
}

export function describeActivity(action: WorkerAction): string {
  const count = action.n ? ` (${action.n})` : ''
  const direction = action.direction !== 'any' ? ` towards ${action.direction}` : ''
  const section = action.section ? ` on the ${action.section}` : ''
  return `${action.type}${count}${direction}${section}`
}
