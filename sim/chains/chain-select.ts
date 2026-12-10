// The `--chain <id>` flag shared by the entries that play chains (`npm run chain`, `npm run experiments`).
import { DRAGON_CHAIN, SKILL_SMOKE_CHAIN, SPEEDRUN_CHAIN, type ChainConfig } from './chain.js'

export const KNOWN_CHAINS: readonly ChainConfig[] = Object.freeze([
  DRAGON_CHAIN,
  SPEEDRUN_CHAIN,
  SKILL_SMOKE_CHAIN,
])

export const CHAIN_USAGE = `  --chain <id>           ${KNOWN_CHAINS.map((c) => c.id).join(' or ')} (default: ${DRAGON_CHAIN.id})`

export type ChainChoice =
  | { readonly ok: true; readonly chain: ChainConfig; readonly rest: readonly string[] }
  | { readonly ok: false; readonly message: string }

/** Takes `--chain <id>` out of `rest`; without it the dragon chain is chosen. */
export function takeChainFlag(rest: readonly string[]): ChainChoice {
  const at = rest.indexOf('--chain')
  if (at < 0) return { ok: true, chain: DRAGON_CHAIN, rest }
  const chain = KNOWN_CHAINS.find((c) => c.id === rest[at + 1])
  if (!chain)
    return { ok: false, message: `--chain needs one of: ${KNOWN_CHAINS.map((c) => c.id).join(', ')}` }
  return { ok: true, chain, rest: [...rest.slice(0, at), ...rest.slice(at + 2)] }
}
