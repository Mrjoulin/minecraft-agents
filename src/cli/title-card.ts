// Renders a title card HTML page to a PNG used as a video's opening card.
// Usage: npm run title-card -- [in.html] [out.png]   (defaults: recordings/assets/title.html → title.png)
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { chromePath } from './chrome.js'

const WIDTH = 1600
const HEIGHT = 900

const input = process.argv[2] ?? 'recordings/assets/title.html'
const output = process.argv[3] ?? 'recordings/assets/title.png'
const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true })
try {
  const page = await browser.newPage()
  await page.setViewport({ width: WIDTH, height: HEIGHT })
  await page.goto('file://' + path.resolve(input))
  await page.screenshot({ path: output })
  console.log(`saved ${output}`)
} finally {
  await browser.close()
}
