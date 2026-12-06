import type { Bot } from 'mineflayer'
import { mineflayer as attachViewer } from 'prismarine-viewer'

const VIEW_DISTANCE_CHUNKS = 5

/** Serves the prismarine 3D view (third person, chase camera) of a bot on `port`. */
export function startViewer(bot: Bot, port: number, viewDistance = VIEW_DISTANCE_CHUNKS): void {
  attachViewer(bot, { port, firstPerson: false, viewDistance })
}
