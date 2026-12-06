// Module dependency rules from docs/CODE_GUIDELINES.md §3. `contracts`, `config` and `runtime` are open to all;
// `contracts` itself may only use `runtime` (for shared types such as Position).
const SHARED = ['contracts', 'config', 'runtime']
const ALLOWED = {
  contracts: [],
  config: [],
  runtime: [],
  telemetry: [],
  llm: ['telemetry'],
  knowledge: [],
  planning: ['knowledge', 'telemetry'],
  memory: ['telemetry'],
  body: ['knowledge', 'telemetry'],
  coordination: ['telemetry'],
  personas: ['knowledge', 'telemetry'],
  agents: ['llm', 'knowledge', 'planning', 'memory', 'coordination', 'telemetry'],
  gm: ['planning', 'personas', 'knowledge', 'body', 'telemetry'],
  cli: ['*'],
}
const SRC_MODULES = Object.keys(ALLOWED).filter((m) => m !== 'cli')

const moduleRules = Object.entries(ALLOWED)
  .filter(([, allowed]) => !allowed.includes('*'))
  .map(([module, allowed]) => {
    const open = module === 'contracts' ? ['runtime'] : [...SHARED, ...allowed]
    const forbidden = SRC_MODULES.filter((m) => m !== module && !open.includes(m))
    return {
      name: `${module}-dependencies`,
      comment: `${module} may import only: ${open.join(', ') || 'nothing in src'}`,
      severity: 'error',
      from: { path: `^src/${module}/` },
      to: { path: `^src/(${[...forbidden, 'cli'].join('|')})/` },
    }
  })

module.exports = {
  forbidden: [
    ...moduleRules,
    {
      name: 'no-src-to-sim-or-apps',
      comment: 'Only the entry points in src/cli wire in dashboards and simulations.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/cli/' },
      to: { path: '^(sim|apps)/' },
    },
    {
      name: 'sim-not-cli',
      severity: 'error',
      from: { path: '^sim/' },
      to: { path: '^(src/cli|apps)/' },
    },
    {
      name: 'apps-read-only',
      comment: 'Dashboards read events only; they never import code that runs the game.',
      severity: 'error',
      from: { path: '^apps/' },
      to: { path: '^(src/(?!contracts|telemetry|runtime|config)[^/]+|sim)/' },
    },
    {
      name: 'only-through-index',
      comment: 'Other modules are imported only through their index.ts.',
      severity: 'error',
      from: { path: '^(src|sim|apps)/([^/]+)/' },
      to: {
        path: '^(src|sim|apps)/[^/]+/.+',
        pathNot: ['^$1/$2/', '^(src|sim|apps)/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'game-libraries-only-in-body-and-gm',
      severity: 'error',
      from: { pathNot: '^src/(body|gm)/' },
      to: {
        path: 'node_modules/(mineflayer|mineflayer-pathfinder|mineflayer-collectblock|prismarine-viewer)/',
      },
    },
    {
      name: 'game-data-only-in-knowledge-and-body',
      comment: 'Game facts reach agents through the knowledge module, never straight from minecraft-data.',
      severity: 'error',
      from: { pathNot: '^src/(knowledge|body)/' },
      to: { path: 'node_modules/minecraft-data/' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    { name: 'not-to-unresolvable', severity: 'error', from: {}, to: { couldNotResolve: true } },
    {
      name: 'no-orphans',
      severity: 'warn',
      from: {
        orphan: true,
        pathNot: ['\\.d\\.ts$', '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|json)$', '\\.config\\.(js|ts)$'],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.d.ts'],
    },
  },
}
