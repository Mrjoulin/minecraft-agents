// The Plan view (task P10) is a separate app. Until it exists, `/plan/<runId>` shows this page, so the link
// on every run already has a stable address. `runId` is a validated run id, so it is safe to print.
export function planPlaceholderPage(runId: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<title>Plan view - ${runId}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 36rem; margin: 4rem auto; padding: 0 16px; }
  @media (prefers-color-scheme: dark) { body { background: #14161a; color: #e6e8ee; } a { color: #8ab4ff; } }
</style>
</head>
<body>
<h1>Plan view comes with P10</h1>
<p>Strategy, tasks and worker plans of run <code>${runId}</code> will be shown here.</p>
<p>Until then the raw events are in the <a href="/runs/${runId}/events.jsonl">run log</a>.</p>
<p><a href="/">Back to Mission Control</a></p>
</body>
</html>
`
}
