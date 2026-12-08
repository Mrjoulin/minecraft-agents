// Paper's launcher (Paperclip) downloads Mojang's server jar and patches it on first start, into
// `cache/`, `libraries/` and `versions/` of the folder it runs in. A run's folder is new every time, so
// without help each run would download and patch again. The template server folder keeps one copy
// (made by starting Paper there once) and every run links to it.
import fs from 'node:fs/promises'
import path from 'node:path'

const PAPER_CACHE_FOLDERS: readonly string[] = Object.freeze(['cache', 'libraries', 'versions'])

async function isFolder(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isDirectory()
  } catch {
    // Not there (Paper never started in the template folder) is the case this function reports.
    return false
  }
}

/** Symlinks the template's Paper cache folders into `serverFolder`; returns the names it linked. */
export async function linkPaperCache(
  templateServerDir: string,
  serverFolder: string,
): Promise<readonly string[]> {
  const linked: string[] = []
  for (const name of PAPER_CACHE_FOLDERS) {
    const source = path.join(templateServerDir, name)
    if (!(await isFolder(source))) continue
    // Junctions are the only directory links a Windows user can create without Developer Mode or admin; the type is ignored elsewhere.
    await fs.symlink(source, path.join(serverFolder, name), process.platform === 'win32' ? 'junction' : 'dir')
    linked.push(name)
  }
  return linked
}
