// Where the runner reads templates from and writes runs to, derived from the repository root.
import path from 'node:path'
import type { RunPaths } from './types.js'

/** The standard layout under `root`; `runsDir` comes from the config so it can be moved. */
export function defaultRunPaths(root: string, runsDir: string = path.join(root, 'runs')): RunPaths {
  return Object.freeze({
    root,
    runsDir,
    checkpointsDir: path.join(root, 'checkpoints'),
    worldsDir: path.join(root, 'sim', 'worlds'),
    scenariosDir: path.join(root, 'sim', 'scenarios'),
    serverDir: path.join(root, 'server'),
  })
}
