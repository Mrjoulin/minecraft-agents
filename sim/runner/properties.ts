// server.properties for one run: the template's file with the run's ports and lean-profile overrides.

export type PropertyValue = string | number | boolean

/** Fixed part of the lean test profile (docs/dragon/06-simulation-and-testing.md §6.4). */
export const LEAN_PROFILE: Readonly<Record<string, PropertyValue>> = Object.freeze({
  'enable-rcon': true,
  'online-mode': false,
  'server-ip': '127.0.0.1',
  'level-name': 'world',
  'view-distance': 6,
  'simulation-distance': 6,
  'spawn-protection': 0,
})

export interface RunProperties {
  readonly gamePort: number
  readonly rconPort: number
  readonly rconPassword: string
  /** Demo run: address the server listens on (`server-ip`); null or absent keeps the lean profile's. */
  readonly serverIp?: string | null
  /** Demo run: `view-distance`; null or absent keeps the lean profile's. */
  readonly viewDistance?: number | null
  /** Demo run with operators: `op-permission-level`; absent keeps the server's. */
  readonly opPermissionLevel?: number
}

/** All overrides of one run, in the order they are written. */
export function runOverrides({
  gamePort,
  rconPort,
  rconPassword,
  serverIp,
  viewDistance,
  opPermissionLevel,
}: RunProperties): Record<string, PropertyValue> {
  return {
    ...LEAN_PROFILE,
    ...(serverIp ? { 'server-ip': serverIp } : {}),
    ...(viewDistance ? { 'view-distance': viewDistance } : {}),
    ...(opPermissionLevel ? { 'op-permission-level': opPermissionLevel } : {}),
    'server-port': gamePort,
    'rcon.port': rconPort,
    'rcon.password': rconPassword,
  }
}

function keyOf(line: string): string | null {
  const at = line.indexOf('=')
  return at < 0 || line.startsWith('#') ? null : line.slice(0, at).trim()
}

/** Replaces the value of every key in `overrides` (appending missing ones) and keeps all other lines. */
export function renderProperties(base: string, overrides: Readonly<Record<string, PropertyValue>>): string {
  const pending = new Map(Object.entries(overrides))
  const lines = base.split('\n').map((line) => {
    const key = keyOf(line)
    const value = key === null ? undefined : pending.get(key)
    if (key === null || value === undefined) return line
    pending.delete(key)
    return `${key}=${String(value)}`
  })
  const kept = lines.at(-1) === '' ? lines.slice(0, -1) : lines
  const appended = [...pending].map(([key, value]) => `${key}=${String(value)}`)
  return [...kept, ...appended].join('\n') + '\n'
}
