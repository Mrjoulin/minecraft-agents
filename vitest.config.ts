import { defineConfig } from 'vitest/config'

// Coverage target from docs/CODE_GUIDELINES.md §11: 80 % lines for the pure-logic modules.
const PURE_MODULES = ['contracts', 'config', 'knowledge', 'coordination', 'personas', 'llm', 'telemetry']
const LINES_THRESHOLD = 80

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'sim/**/*.test.ts', 'apps/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: PURE_MODULES.map((m) => `src/${m}/**/*.ts`),
      exclude: ['**/*.test.ts', '**/index.ts'],
      thresholds: Object.fromEntries(
        PURE_MODULES.map((m) => [`src/${m}/**/*.ts`, { lines: LINES_THRESHOLD }]),
      ),
    },
  },
})
