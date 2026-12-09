// Waking the autonomous worker for a call (task A7). A call to come over interrupts the running action,
// like the classic worker's; a request to wait only wakes the mind and never cancels what the worker is
// doing (the commander does not ask a busy worker to stand still).
import type { MissionBus } from '../../../coordination/index.js'
import type { AgentRuntime } from '../../runtime/index.js'

/** Wakes the worker's runtime when a call reaches it; returns the way to stop. */
export function wakeOnCall(
  missions: Pick<MissionBus, 'onDelivery'>,
  agent: string,
  runtime: Pick<AgentRuntime, 'alert'>,
): () => void {
  return missions.onDelivery(agent, (delivery) => {
    if (delivery.type !== 'meet') return
    const comeOver = delivery.meet.kind === 'come_to_me'
    runtime.alert(`${delivery.from} ${comeOver ? 'calls you over' : 'is coming to you'}`, comeOver)
  })
}
