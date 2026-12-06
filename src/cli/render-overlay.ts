// Renders the side-panel overlay (transparent PNG frames) for a gameplay recording, from a run's event log.
// Usage: npm run render-overlay -- <run.jsonl> <outDir> <offsetSec> <videoSec> [speed=2] [fps=5] [tailSec=14]
//   offsetSec: log time (s) that matches the first frame of the recording
//   videoSec:  recording length (s); the tail shows the final result over a frozen last frame
import fs from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import type { RunEvent } from '../contracts/index.js'
import { readEvents } from '../telemetry/index.js'
import { chromePath } from './chrome.js'

const OVERLAY_PAGE = 'recordings/assets/overlay.html'
const WIDTH = 1920
const HEIGHT = 1080
const PROGRESS_EVERY = 100

/** Functions the overlay page defines on `window`. */
interface OverlayWindow {
  load(events: readonly RunEvent[], startT: number, goal: string): void
  renderAt(t: number, card: boolean): void
}

const [logFile, outDir, offsetArg, videoArg, speedArg = '2', fpsArg = '5', tailArg = '14'] =
  process.argv.slice(2)
if (!logFile || !outDir || !offsetArg || !videoArg) {
  console.error(
    'Usage: npm run render-overlay -- <run.jsonl> <outDir> <offsetSec> <videoSec> [speed] [fps] [tailSec]',
  )
  process.exit(1)
}
const offsetMs = Number(offsetArg) * 1000
const speed = Number(speedArg)
const fps = Number(fpsArg)
const gameplayOut = Number(videoArg) / speed
const totalOut = gameplayOut + Number(tailArg)
const frames = Math.ceil(totalOut * fps)

const events = readEvents(logFile)
const gmText = (prefix: string) =>
  events.find((e) => e.kind === 'gm' && typeof e.text === 'string' && e.text.startsWith(prefix))
const goalText = gmText('Goal: ')?.text
const goal = typeof goalText === 'string' ? goalText.replace(/^Goal: /, '') : ''
const startT = gmText('Session started')?.t ?? offsetMs
const finalT = Math.max(...events.map((e) => e.t))

fs.mkdirSync(outDir, { recursive: true })
const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true })
try {
  const page = await browser.newPage()
  await page.setViewport({ width: WIDTH, height: HEIGHT })
  await page.goto('file://' + path.resolve(OVERLAY_PAGE))
  await page.evaluate(
    (evs, s, g) => {
      ;(globalThis as unknown as OverlayWindow).load(evs, s, g)
    },
    events,
    startT,
    goal,
  )
  for (let i = 0; i < frames; i++) {
    const outT = i / fps
    const inTail = outT >= gameplayOut
    const logT = inTail ? finalT : offsetMs + outT * speed * 1000
    await page.evaluate(
      (t, card) => {
        ;(globalThis as unknown as OverlayWindow).renderAt(t, card)
      },
      logT,
      inTail,
    )
    const file = path.join(outDir, `f${String(i).padStart(5, '0')}.png`) as `${string}.png`
    await page.screenshot({ path: file, omitBackground: true })
    if (i % PROGRESS_EVERY === 0) console.log(`frame ${i}/${frames}`)
  }
  console.log(`done: ${frames} frames at ${fps} fps (${totalOut.toFixed(1)} s)`)
} finally {
  await browser.close()
}
