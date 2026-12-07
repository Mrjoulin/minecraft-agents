// `npm run sim -- report ...`: prints the comparison tables for batches or runs. Wiring only.
import { buildReport, formatReport, parseReportArgs, REPORT_USAGE } from '../../sim/report/index.js'

export async function runReportCommand(argv: readonly string[]): Promise<number> {
  const args = parseReportArgs(argv)
  if (!args.ok) {
    console.error(`${args.message}\n\n${REPORT_USAGE}`)
    return 2
  }
  const report = await buildReport(args.inputs, args.by)
  console.log(args.json ? JSON.stringify(report, null, 2) : formatReport(report))
  return report.runs.length > 0 ? 0 : 1
}
