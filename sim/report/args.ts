// Arguments of `npm run sim -- report <inputs...> [--by variant|scenario|variant+scenario] [--json]`.
import { GROUP_BYS, type GroupBy } from './aggregate.js'

export const REPORT_USAGE =
  'Usage: npm run sim -- report <batch folder | run folder | runs folder>... [--by variant|scenario|world|variant+scenario|variant+world|scenario+world|variant+scenario+world] [--json]'

export type ReportArgs =
  | { readonly ok: true; readonly inputs: readonly string[]; readonly by: GroupBy; readonly json: boolean }
  | { readonly ok: false; readonly message: string }

const isGroupBy = (value: string): value is GroupBy => (GROUP_BYS as readonly string[]).includes(value)

export function parseReportArgs(argv: readonly string[]): ReportArgs {
  const inputs: string[] = []
  let by: GroupBy = 'variant'
  let json = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--json') json = true
    else if (arg === '--by') {
      const value = argv[++i] ?? ''
      if (!isGroupBy(value)) return { ok: false, message: `--by must be one of ${GROUP_BYS.join(', ')}` }
      by = value
    } else if (arg.startsWith('--')) return { ok: false, message: `Unknown option ${arg}` }
    else inputs.push(arg)
  }
  if (inputs.length === 0) return { ok: false, message: 'Name at least one batch or run folder' }
  return { ok: true, inputs, by, json }
}
