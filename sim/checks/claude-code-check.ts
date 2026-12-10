// One live call through the claude-code transport: spawns the real headless CLI once and prints the
// parsed reply and the wall-clock latency. Needs the machine's Claude Code login. Usage:
//   npx tsx sim/checks/claude-code-check.ts
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { createClaudeCodeTransport } from '../../src/llm/index.js'
import { systemClock } from '../../src/runtime/index.js'

const config = loadConfig(readProcessEnv())
const transport = createClaudeCodeTransport({
  defaultModel: config.llm.model,
  defaultModelExplicit: config.llm.modelExplicit,
  clock: systemClock,
})
const started = Date.now()
const completion = await transport({
  agent: 'claude-code-check',
  model: config.llm.model,
  system: 'You answer with plain JSON only.',
  user: 'reply with {"ok":true}',
  temperature: 0,
  maxTokens: 100,
})
const ms = Date.now() - started
console.log(`content: ${completion.content}`)
console.log(`tokens:  ${completion.tokens === null ? 'unknown' : String(completion.tokens)}`)
console.log(`latency: ${String(ms)} ms`)
// The transport's injected-clock timeout leaves a live timer (up to 180 s) after the call; exiting
// keeps the check from idling until it fires.
process.exit(0)
