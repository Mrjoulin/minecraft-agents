// Low-level building blocks shared by every module: time, timeouts, errors, positions.
export { systemClock, type Clock } from './clock.js'
export { withTimeout } from './timeout.js'
export { errorMessage, errorDetail } from './errors.js'
export { describeIssues, hasIssues, showValue, type IssueLike, type IssuesLike } from './issues.js'
export { position, distance, offset, type Position } from './geometry.js'
