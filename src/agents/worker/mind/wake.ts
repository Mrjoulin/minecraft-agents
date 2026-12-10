// Waking a worker for a request to meet (task A2, #128): a call from someone who cannot give an order
// from where it stands should not wait behind a long walk, so the running skill is interrupted and the
// mind wakes at once. The wiring code subscribes the worker's runtime to its inbox with this function.
import type { SpeechMessage } from '../../../contracts/index.js'
import type { MissionBus } from '../../../coordination/index.js'
import type { AgentRuntime } from '../../runtime/index.js'
import type { WorkerMind } from './types.js'

/** Interrupts the worker's running skill when a request to meet reaches it; returns the way to stop. */
export function wakeOnMeet(
  missions: Pick<MissionBus, 'onDelivery'>,
  agent: string,
  runtime: Pick<AgentRuntime, 'alert'>,
): () => void {
  return missions.onDelivery(agent, (delivery) => {
    if (delivery.type === 'meet') runtime.alert(`${delivery.from} calls you over`, true)
  })
}

/**
 * What a worker does with a line it hears: words addressed to it that came without a structured payload
 * (those are in its inbox already) reach its mind, and the runtime wakes it for the next decision. The
 * running skill is not interrupted: words are information, not an emergency.
 */
export function wakeOnSpeech(
  agent: string,
  mind: Pick<WorkerMind, 'hear'>,
  runtime: Pick<AgentRuntime, 'alert'>,
): (message: SpeechMessage) => void {
  return (message) => {
    if (message.speaker === agent || message.to !== agent || message.payload) return
    mind.hear(message.speaker, message.text)
    runtime.alert(`${message.speaker} spoke to you`, false)
  }
}
