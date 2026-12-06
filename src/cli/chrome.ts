// Location of the Chrome binary used for recordings; CHROME_PATH overrides the macOS default.
import { loadConfig, readProcessEnv } from '../config/index.js'

export function chromePath(): string {
  return loadConfig(readProcessEnv()).chromePath
}
