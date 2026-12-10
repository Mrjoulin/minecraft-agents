// Cloning a world folder: copy-on-write where the file system allows it (APFS, btrfs, XFS), so a
// 300 MB world takes well under a second; a plain recursive copy otherwise.
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { CloneResult } from './types.js'

const execFileAsync = promisify(execFile)
const CLONE_TIMEOUT_MS = 120_000

/**
 * The live server holds this lock file open exclusively, so a plain copy of a running world fails with
 * EBUSY on Windows; no restored world needs it, because every server start makes its own.
 */
const SERVER_LOCK_FILE = 'session.lock'

/** The `cp` invocation that clones `from` to a new folder `to`; null on platforms without one. */
export function cloneCommand(
  platform: NodeJS.Platform,
  from: string,
  to: string,
): { readonly command: string; readonly args: readonly string[] } | null {
  if (platform === 'darwin') return { command: 'cp', args: ['-c', '-R', from, to] }
  if (platform === 'linux') return { command: 'cp', args: ['-R', '--reflink=auto', from, to] }
  return null
}

/** Throws unless `child` is strictly inside `parent`; guards every delete the runner does. */
export function assertInside(parent: string, child: string): void {
  const relative = path.relative(parent, child)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${child} is not inside ${parent}`)
  }
}

/** Clones `from` to `to` (which must not exist yet; its parent is created). */
export async function cloneFolder(
  from: string,
  to: string,
  platform: NodeJS.Platform = process.platform,
): Promise<CloneResult> {
  await fs.mkdir(path.dirname(to), { recursive: true })
  const command = cloneCommand(platform, from, to)
  if (command) {
    try {
      await execFileAsync(command.command, [...command.args], { timeout: CLONE_TIMEOUT_MS })
      return { method: 'clone' }
    } catch {
      // Not every file system can clone (other volume, ext4); the plain copy below is the intended fallback.
      await fs.rm(to, { recursive: true, force: true })
    }
  }
  await fs.cp(from, to, { recursive: true, filter: (src) => path.basename(src) !== SERVER_LOCK_FILE })
  return { method: 'copy' }
}
