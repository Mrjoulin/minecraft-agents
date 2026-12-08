# Code structure and style guidelines

Binding for all new code in this repository. The prototype grew as a dozen files in one folder,
with global state, `process.env` read in several places and agents reaching into each other's
modules. That was fine for a demo and does not scale to five people and a long-horizon goal. These
rules keep the code base easy to split between lanes, test in isolation and run many times in
parallel. Most rules are checked by tools (section 11), so they hold without anyone policing them.

If a rule gets in the way, change it in a pull request to this file with the reason; do not work
around it in code.

## 1. Principles

1. **Modules by domain, layers by dependency.** Code is grouped by what it is about (body,
   planning, coordination…), and modules may only depend on modules below them (section 3).
2. **Pure core, thin edges.** Logic that decides things (hearing radius, plan checks, belief
   scoring, progress measurement) is pure functions over plain data. Everything that touches the
   outside world (Mineflayer, RCON, HTTP, files, clock, randomness) sits in small adapters that are
   passed in. Pure code is tested with unit tests in milliseconds; adapters are tested by scenarios.
3. **No global state.** Nothing is stored at module level except constants. A run's state lives in
   objects created for that run. This is required for running several runs in one process (arena
   mode, SimBody batches) and for tests that do not leak into each other.
4. **Explicit dependencies.** Components are created by factory functions that receive what they
   need (`createSpeechBus({ radii, clock, record })`). No module reaches out for a singleton.
5. **Validate at the boundary, trust inside.** Every value that comes from outside the process
   (LLM replies, env, scenario files, RCON output, HTTP requests, files on disk) is parsed with a
   zod schema where it enters. Inside, types are trusted.
6. **Small and boring beats clever.** Short files, short functions, obvious names, no
   metaprogramming.

## 2. Repository layout

```
src/
  runtime/         low-level helpers shared by all: clock, timeouts, error messages, positions
  config/          load and validate configuration; the only place that reads process.env
  contracts/       shared zod schemas and types: body API, events, personas, replies, later missions and plans
  telemetry/       event writer, run registry, logger
  llm/             LLM gateway: provider client, live/record/replay/stub modes, budgets
  knowledge/       game facts: items, mobs, day and night, the demo hut blueprint; later lookup tools
  planning/        plan document store, form checks, progress measurement
  memory/          per-agent memory store (SQLite)
  body/            Mineflayer: connection, executor chains, skills/<area>/, vendor/ (forked plugins)
  coordination/    speech bus, mission protocol, rendezvous
  personas/        trait and motive catalogue, behaviour hooks, non-disclosure guard
  agents/          runtime/, worker/, commander/ (incl. observer and beliefs), prompts/
  gm/              Game Master: world control (RCON), setup, assists, measurement, reveal, scoring
  cli/             entry points: demo, sim, record, summarize (thin: parse args, wire, run)
sim/
  runner/          single run, parallel orchestrator, checkpoints
  simbody/         abstract simulator implementing the skill API
  scenarios/       scenario modules, one file per scenario (see scenarios/README.md)
  suite/           helpers the scenarios share: builders, setup commands, markers, milestone ids; `sim -- list`
  kits.ts          named inventories for scenarios
  worlds/          world template manifests (world folders are not in git)
  checks/          manual checks against a running server, until scenarios replace them (P5)
  chains/          nightly L2/L3 chained runs with per-milestone success rates (E3)
apps/
  dashboard/       per-run spectator view (server + static page)
  mission-control/ all runs at a glance
  plan-view/       strategy, tasks, worker plans, revisions
scripts/           shell scripts only: start/reset server, video composition
docs/
```

Rules:

- Every folder under `src/`, `sim/` and `apps/` is a **module** with an `index.ts` that exports its
  public API. Other modules import only from that `index.ts`, never from files inside
  (`import { createSpeechBus } from '../coordination/index.js'`, not `…/coordination/bus.js`).
- Inside a module, split by responsibility once a file passes about 250 lines; sub-folders are
  fine (`body/skills/mining/`), and they follow the same `index.ts` rule toward the outside.
- Node scripts belong in `src/cli/` or `sim/`, not in `scripts/`. One-off experiments go in a
  branch or a scratch folder, never into `main`.
- Unit tests sit next to the code they test (`speech-bus.ts`, `speech-bus.test.ts`). Test
  fixtures go in a `__fixtures__/` folder inside the module.

## 3. Dependency rules

A module may import only the modules listed in its row. `runtime`, `contracts` and `config` are
available to everyone.

| Module         | May import                                                            | Notes                                                                                                    |
| -------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `runtime`      | —                                                                     | Small, dependency-free helpers only                                                                      |
| `contracts`    | `zod`, types from `runtime`                                           | No runtime code besides schemas                                                                          |
| `config`       | —                                                                     | Only place that reads `process.env`                                                                      |
| `telemetry`    | —                                                                     |                                                                                                          |
| `llm`          | `telemetry`                                                           |                                                                                                          |
| `knowledge`    | —                                                                     | Only place besides `body` that imports `minecraft-data`                                                  |
| `planning`     | `knowledge`, `telemetry`                                              |                                                                                                          |
| `memory`       | `telemetry`                                                           |                                                                                                          |
| `body`         | `knowledge`, `telemetry`                                              | Only place besides `gm` that imports `mineflayer*`                                                       |
| `coordination` | `telemetry`                                                           |                                                                                                          |
| `personas`     | `knowledge`, `telemetry`                                              |                                                                                                          |
| `agents`       | `llm`, `knowledge`, `planning`, `memory`, `coordination`, `telemetry` | **Not** `body`, `personas` or `gm`: skills and persona hooks are injected as interfaces from `contracts` |
| `gm`           | `planning`, `personas`, `knowledge`, `body`, `telemetry`              | Holds the ground truth                                                                                   |
| `sim/*`        | everything in `src/` except `cli`                                     |                                                                                                          |
| `cli`          | everything, including `sim/` and `apps/`                              | Wiring only, no logic                                                                                    |
| `apps/*`       | `telemetry` (read side)                                               | Read events and run files; never import agents or the game                                               |

Two of these rules protect the experiment itself, not just the code:

- `agents` cannot import `personas` or `gm`, so no agent can read the hidden traits and motives,
  even by accident. A worker receives its own persona and hooks at construction time from the
  wiring code.
- `apps` cannot import anything that runs the game, so dashboards can only show what was logged.

No import cycles, between modules or inside one.

## 4. TypeScript

- New code is TypeScript. Existing `.js` files are converted when they are moved (task P0).
- `tsconfig.json`: `"strict": true`, `"noUncheckedIndexedAccess": true`,
  `"noImplicitOverride": true`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`,
  `"verbatimModuleSyntax": true`, target ES2023. Imports use the `.js` extension, as Node ESM
  requires.
- TypeScript **6.0.x**. typescript-eslint, which runs the type-aware lint rules, supports
  TypeScript below 6.1 (December 2026); move to 7.x when it does.
- No `any`. Use `unknown` and parse with zod. `as` casts need a comment saying why they are safe.
- Types for data that crosses a boundary come from zod schemas (`type Mission = z.infer<typeof
MissionSchema>`), so the schema and the type cannot drift apart.
- Prefer `type` aliases and discriminated unions; no `enum` (use string literal unions); no
  classes for plain data. Classes are allowed for stateful components where they read better, but
  factory functions returning an object are the default.
- Mark data read-only (`readonly`, `ReadonlyArray`, `Readonly<…>`) and return new objects instead
  of mutating arguments.

## 5. Naming

| Thing                             | Style                                     | Example                                      |
| --------------------------------- | ----------------------------------------- | -------------------------------------------- |
| Files and folders                 | kebab-case                                | `mission-protocol.ts`, `body/skills/mining/` |
| Types, schemas                    | PascalCase; schemas end in `Schema`       | `WorkerPlan`, `WorkerPlanSchema`             |
| Functions, variables              | camelCase; functions start with a verb    | `measureProgress`, `createPlanStore`         |
| Factories                         | `create…`                                 | `createExecutor(deps)`                       |
| Booleans                          | `is`, `has`, `can`, `should`              | `isDark`, `canOrder`                         |
| Module-level constants            | UPPER_SNAKE_CASE, named for their meaning | `ORDER_RADIUS_BLOCKS`, `SKILL_TIMEOUT_MS`    |
| Units                             | in the name when not obvious              | `timeoutMs`, `radiusBlocks`, `gameMinutes`   |
| Event kinds                       | lowercase, dotted                         | `skill.end`, `plan.revision`                 |
| Skill and tool names (LLM-facing) | snake_case                                | `branch_mine`, `check_plan`                  |

## 6. Functions, files and formatting

- Functions ≤ 50 lines, nesting ≤ 3 levels, ≤ 4 parameters (use an options object beyond that).
- Files ≤ 300 lines as a target, 400 as a hard limit (lint warning, then review).
- Early returns instead of deep `if` nesting.
- No magic numbers: radii, timeouts, counts and thresholds are named constants or config values.
- Formatting is done by Prettier, never by hand: `semi: false`, `singleQuote: true`,
  `printWidth: 110`, `trailingComma: 'all'`. The one-time reformat of the prototype (which used
  "standard" style with a space before function parentheses) happens in task P0.
- Comments say _why_, not _what_. Every exported function and type gets a one-line doc comment.
  No commented-out code.

## 7. Errors, async and resources

- **Expected failures are values.** A skill that cannot find a path returns
  `{ ok: false, code: 'NO_PATH', … }` (see the skill contract in
  [docs/dragon/04-skills.md](dragon/04-skills.md#41-skill-contract)). Throw only for programmer
  errors and broken invariants.
- **Never swallow errors.** `.catch(() => {})` is not allowed. If an error is really harmless,
  catch it, record an event saying so, and add a comment. (The prototype has six of these; P0
  removes them.)
- Every `await` on I/O has a timeout, and long operations accept an `AbortSignal` and pass it on.
- Every listener, interval and child process registered by a component is released by its
  `close()` / `dispose()`; components that own resources expose one.
- No floating promises: either `await` them or hand them to a helper that records failures.
- Time and randomness come from injected `clock` and `random` objects, so tests and SimBody can
  control them.

## 8. Configuration and secrets

- `src/config/` reads environment variables and scenario/run settings once, validates them with
  zod and returns a frozen config object. Nothing else reads `process.env`.
- Defaults live in the config schema, not scattered through the code.
- Secrets (LLM key, RCON password) come only from the environment, are never logged, never put
  into events and never sent to the dashboard.

## 9. Logging and events

- Library code does not call `console.log`. Facts about the run are **events** written through
  the telemetry module (`record('skill.end', {...})`); developer diagnostics go through the
  logger from the run context.
- Only `cli/` and `sim/runner` print to the terminal.
- Event payloads have schemas in `contracts`; dashboards and metrics read nothing but events.

## 10. LLM prompts

- Prompts live in `src/agents/prompts/`, one file per prompt, as functions that take typed inputs
  and return the message list. No prompt text inside agent logic.
- Every prompt has a matching reply schema in `contracts`; replies are parsed with it, and an
  invalid reply is retried or turned into a typed failure.
- Prompts must not contain strategy (see the experiment rules in [AGENTS.md](../AGENTS.md)).
  Prompt changes are reviewed like code; snapshot tests make every change visible in the diff.

## 11. Enforcement

| Tool                                                 | Enforces                                                                                                                                                                                                     | Runs                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Prettier 3                                           | Formatting                                                                                                                                                                                                   | On save; pre-commit on staged files; CI    |
| ESLint 10 + typescript-eslint (strict, type-checked) | No `any`, no floating promises, no unused code, complexity and size limits (`max-lines`, `max-lines-per-function`, `max-depth`, `max-params`), `no-console` outside `cli`, no `process.env` outside `config` | Pre-commit; CI                             |
| dependency-cruiser                                   | The dependency table in section 3, `index.ts`-only imports, no cycles, `mineflayer` and `minecraft-data` only where allowed                                                                                  | CI                                         |
| `tsc --noEmit`                                       | Types                                                                                                                                                                                                        | CI                                         |
| knip                                                 | Unused files, exports and dependencies                                                                                                                                                                       | CI (weekly report at first, then blocking) |
| Vitest + coverage (v8)                               | Unit tests; ≥ 80 % line coverage for `contracts`, `config`, `knowledge`, `planning`, `coordination`, `personas`, `llm`, `telemetry`                                                                          | Pre-push; CI                               |
| simple-git-hooks + lint-staged                       | Runs Prettier and ESLint on staged files before each commit                                                                                                                                                  | Locally                                    |

`npm run check` runs everything CI runs, so a green local check means a green CI.

## 12. Pull request checklist

- [ ] `npm run check` passes (format, lint, dependency rules, types, tests).
- [ ] New logic has unit tests; new skills have a scenario; the task's "done when" is met.
- [ ] No new module-level state, no `process.env` outside `config`, no `console.log` in library code.
- [ ] Inputs from outside the process are parsed with a schema.
- [ ] Contract changes are approved by every lane.
- [ ] Prompts contain no strategy (except the reviewed `speedrun-route` briefing of the informed E4 arm); agents cannot reach persona or Game Master data.
- [ ] Docs updated if behaviour, commands or rules changed.

## 13. Moving the prototype (task P0, done)

The prototype was moved into this structure once, before the lanes split, so that nobody builds on
the old layout. Behaviour did not change in the move. Where each part went:

| Prototype                          | New place                                                                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/config.js`                    | `src/config/load-config.ts` (zod schema for the environment)                                                                                                                 |
| `src/events.js`                    | `src/telemetry/` (run-scoped `createRunLog` instead of module globals; `readEvents` for tools)                                                                               |
| `src/llm.js`                       | `src/llm/` (`createLlmClient` with injected fetch, clock and telemetry)                                                                                                      |
| `src/speech.js`                    | `src/coordination/speech-bus.ts`                                                                                                                                             |
| `src/guard.js`                     | `src/personas/guard.ts`                                                                                                                                                      |
| `src/personas.js`                  | `src/personas/catalogue.ts`; the demo roster moved to `src/gm/roster.ts`                                                                                                     |
| `src/skills.js`, `src/building.js` | `src/body/`: `connection`, `movement`, `gathering`, `chests`, `crafting`, `building`, `door`, `perception`, assembled into the `Body` interface by `create-body.ts`          |
| `src/blueprint.js`                 | `src/knowledge/hut-blueprint.ts`                                                                                                                                             |
| `src/agents/worker.js`             | `src/agents/worker/` (`worker.ts`, `actions.ts`, `state.ts`, `types.ts`); trait and motive effects moved to `src/personas/hooks.ts` and are injected                         |
| `src/agents/commander.js`          | `src/agents/commander/commander.ts`; prompts in `src/agents/prompts/`, where `HUT_BRIEF` stays until A4 deletes it                                                           |
| `src/agents/observer.js`           | `src/agents/commander/observer.ts` and `sightings.ts`                                                                                                                        |
| `src/gm.js`, `src/startGate.js`    | `src/gm/`: `server-console`, `world-setup`, `announcements`, `start-gate`, `scoring`, `roster`                                                                               |
| `src/index.js`                     | `src/cli/demo.ts`                                                                                                                                                            |
| `src/dashboard/`                   | `apps/dashboard/`                                                                                                                                                            |
| `scripts/*.js`                     | `src/cli/` (summarize, record, title-card, render-overlay, patch-viewer) and `sim/checks/` (build, door, deposit, stop-latch, probe, inspect-camp, look-at-hut, fake-viewer) |
| `test/*.test.js`                   | next to the modules they test, as `.test.ts` (Vitest)                                                                                                                        |

Stateful agent components (worker, commander, observer) are classes behind `create…` factories:
each behaviour is a short method, which keeps them within the size limits of section 6.
