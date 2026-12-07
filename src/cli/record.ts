// Records the dashboard (3D view + panels) to a video with headless Chrome.
// Usage: npm run record -- <seconds> <out.webm>
import puppeteer from 'puppeteer-core'
import { loadConfig, readProcessEnv } from '../config/index.js'
import { systemClock } from '../runtime/index.js'
import { chromePath } from './chrome.js'

const SERVER_WAIT_MS = 60000
const POLL_MS = 1000
const WIDTH = 1600
const HEIGHT = 900

const seconds = Number(process.argv[2] ?? 60)
const out = process.argv[3] ?? 'recordings/raw/demo.webm'
const config = loadConfig(readProcessEnv())
const url = `http://127.0.0.1:${config.dashboardPort}/`

async function waitForServer(target: string): Promise<void> {
  const deadline = systemClock.now() + SERVER_WAIT_MS
  while (systemClock.now() < deadline) {
    const ok = await fetch(target).then(
      (res) => res.ok,
      () => false, // not up yet
    )
    if (ok) return
    await systemClock.sleep(POLL_MS)
  }
  throw new Error(`Dashboard not reachable at ${target}`)
}

await waitForServer(url)
// --use-angle=metal is macOS-only: on Windows Chrome silently falls back to the Basic Render
// Driver (software), which turns the 3D view into a slideshow. Pick the backend by platform.
const ANGLE_BACKEND =
  process.platform === 'darwin'
    ? ['--use-angle=metal']
    : process.platform === 'win32'
      ? ['--use-angle=d3d11']
      : []
const browser = await puppeteer.launch({
  executablePath: chromePath(),
  headless: true,
  args: [...ANGLE_BACKEND, '--enable-gpu', '--ignore-gpu-blocklist', `--window-size=${WIDTH},${HEIGHT}`],
})
try {
  const page = await browser.newPage()
  await page.setViewport({ width: WIDTH, height: HEIGHT })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  // page.record() replaces screencast() but is experimental and writes mp4; the video scripts expect webm.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const recorder = await page.screencast({ path: out as `${string}.webm` })
  await systemClock.sleep(seconds * 1000)
  await recorder.stop()
  console.log(`saved ${out}`)
} finally {
  await browser.close()
}
