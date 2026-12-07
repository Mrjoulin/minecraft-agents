import { failed, type SkillResult } from '../contracts/index.js'
import { errorMessage } from '../runtime/index.js'

const CHAIN_ORDER = ['danger', 'needs', 'mission', 'idle'] as const
const CLOSED = 'Skill chains closed'
const CANCELLED = 'Skill cancelled'

/** A chain's place in body scheduling, from immediate danger to idle work. */
export type SkillChain = (typeof CHAIN_ORDER)[number]

/** An operation that settles only after releasing any resources it acquired. */
interface ChainStep<Out> {
  readonly chain: SkillChain
  readonly run: (signal: AbortSignal) => Promise<SkillResult<Out>>
  readonly signal?: AbortSignal
}

interface QueuedStep {
  readonly chain: SkillChain
  readonly controller: AbortController
  readonly execute: () => Promise<() => void>
  readonly discard: (detail: string) => void
}

async function runStep<Out>(run: ChainStep<Out>['run'], signal: AbortSignal): Promise<SkillResult<Out>> {
  try {
    return await run(signal)
  } catch (error) {
    const detail =
      error instanceof Error || typeof error === 'string' ? errorMessage(error) : 'Unexpected skill failure'
    return failed('INTERNAL', detail, 0)
  }
}

function finishStep<Out>(result: SkillResult<Out>, signal: AbortSignal): SkillResult<Out> {
  if (!signal.aborted) return result
  const reason: unknown = signal.reason
  return failed('CANCELLED', typeof reason === 'string' ? reason : CANCELLED, result.took)
}

class SkillChains {
  private readonly queues: Record<SkillChain, QueuedStep[]> = { danger: [], needs: [], mission: [], idle: [] }
  private active?: QueuedStep
  private draining?: Promise<void>
  private closed = false

  private takeNext(): QueuedStep | undefined {
    for (const chain of CHAIN_ORDER) {
      const next = this.queues[chain].shift()
      if (next) return next
    }
    return undefined
  }

  private async drain(): Promise<void> {
    try {
      while (!this.closed) {
        const step = this.takeNext()
        if (!step) return
        this.active = step
        const finish = await step.execute()
        this.active = undefined
        finish()
      }
    } finally {
      this.active = undefined
      this.draining = undefined
    }
  }

  private cancelStep(step: QueuedStep): void {
    if (this.active === step) {
      step.controller.abort(CANCELLED)
      return
    }
    const queue = this.queues[step.chain]
    const index = queue.indexOf(step)
    if (index < 0) return
    queue.splice(index, 1)
    step.discard(CANCELLED)
  }

  private enqueue(step: QueuedStep): void {
    this.queues[step.chain].push(step)
    if (this.active && CHAIN_ORDER.indexOf(step.chain) < CHAIN_ORDER.indexOf(this.active.chain)) {
      this.active.controller.abort(`Pre-empted by ${step.chain} chain`)
    }
    this.draining ??= Promise.resolve().then(() => this.drain())
  }

  /** Queues one step. A running lower-priority step is aborted and can report partial work to its caller. */
  submit<Out>({ chain, run, signal }: ChainStep<Out>): Promise<SkillResult<Out>> {
    if (this.closed) return Promise.resolve(failed('CANCELLED', CLOSED, 0))
    if (signal?.aborted) return Promise.resolve(failed('CANCELLED', CANCELLED, 0))

    return new Promise<SkillResult<Out>>((resolve) => {
      const controller = new AbortController()
      const cancel = () => {
        this.cancelStep(step)
      }
      const settle = (result: SkillResult<Out>) => {
        signal?.removeEventListener('abort', cancel)
        resolve(result)
      }
      const step: QueuedStep = {
        chain,
        controller,
        async execute() {
          const result = await runStep(run, controller.signal)
          // Clear the active slot before resolving the caller's promise.
          return () => {
            settle(finishStep(result, controller.signal))
          }
        },
        discard: (detail) => {
          settle(failed('CANCELLED', detail, 0))
        },
      }
      signal?.addEventListener('abort', cancel, { once: true })
      this.enqueue(step)
    })
  }

  /** Discards queued work, aborts the active step, and waits for it to clean up. */
  async close(): Promise<void> {
    this.closed = true
    this.active?.controller.abort(CLOSED)
    for (const chain of CHAIN_ORDER) {
      for (const step of this.queues[chain].splice(0)) step.discard(CLOSED)
    }
    await this.draining
  }
}

/** Schedules one body's skills and pre-empts lower chains without replaying interrupted skill calls. */
export function createSkillChains(): SkillChains {
  return new SkillChains()
}
