// Which Minecraft server the simulations start: the vanilla jar (default) or Paper (docs/dragon/07-tech-stack.md).
import path from 'node:path'

export const SERVER_FLAVOURS = ['vanilla', 'paper'] as const
export type ServerFlavour = (typeof SERVER_FLAVOURS)[number]

export const DEFAULT_SERVER_FLAVOUR: ServerFlavour = 'vanilla'

const JAR_NAMES: Readonly<Record<ServerFlavour, string>> = Object.freeze({
  vanilla: 'server.jar',
  paper: 'paper.jar',
})

/** File name of a flavour's jar in the template server folder: `server.jar` or `paper.jar`. */
export function serverJarName(flavour: ServerFlavour): string {
  return JAR_NAMES[flavour]
}

/** The jar a flavour uses when `MC_SERVER_JAR` is not set: `<root>/server/server.jar` or `.../paper.jar`. */
export function defaultServerJar(root: string, flavour: ServerFlavour): string {
  return path.join(root, 'server', serverJarName(flavour))
}
