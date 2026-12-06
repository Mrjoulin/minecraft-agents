# Scenario suite (task E1)

38 scenarios, found by id anywhere below this folder. List them with

```bash
npm run sim -- list [--suite smoke|milestones|skills|nightly] [--tag <tag>]
```

and run one with `npm run sim -- run <id> --port 25600 --rcon-port 25601`.

## Layout

| Folder               | What                                                                   | Owner  |
| -------------------- | ---------------------------------------------------------------------- | ------ |
| `milestones/`        | One team scenario per game phase M0 to M8 (`m0-camp` ... `m8-the-end`) | lane 1 |
| `skills/survival/`   | S2: eating, fleeing, three nights                                      | lane 3 |
| `skills/mining/`     | S3: logs, stone, iron from the surface, diamonds                       | lane 2 |
| `skills/crafting/`   | S4: planks, tools, smelting, iron gear, diamond pickaxe                | lane 5 |
| `skills/navigation/` | S5: go to, 1,000-block trip and back, find a village                   | lane 2 |
| `skills/combat/`     | S6: one against three zombies                                          | lane 3 |
| `skills/ranged/`     | S7: bow at static targets                                              | lane 3 |
| `skills/food/`       | S8: hunt and cook, shear and craft beds, feed a team for two days      | lane 2 |
| `skills/portal/`     | S9: portal from obsidian and from buckets, used both ways              | lane 2 |
| `skills/nether/`     | S10: find the fortress, blaze rods, bartering for pearls               | lane 3 |
| `skills/stronghold/` | S11: eyes of ender to an opened portal                                 | lane 2 |
| `skills/end/`        | S12: crystals, the dragon                                              | lane 3 |

Shared helpers (builders, setup commands, markers, milestone ids) are in `sim/suite/`; kits in `sim/kits.ts`;
places in `sim/worlds/local.json`.

## Tags

Every scenario carries: `phase:m0` ... `phase:m8` (where a team first needs it), at least one suite tag
(`suite:smoke` about ten short ones, `suite:milestones`, `suite:skills`, `suite:nightly`) and, for skill
scenarios, one `skill:<name>` per skill it calls. The kind (`milestone` or `skill`) is the scenario's own
`kind` field. Tags and `measure` are for people and reports; they are never shown to agents. A team launcher
must not forward `scenario.tags`, `scenario.measure` or the success predicates to a prompt.

## Rules for every scenario

1. Team scenarios use `DRAGON_GOAL` ("Defeat the Ender Dragon") and nothing else. A start may differ (place, kit,
   placed blocks); advice, phase lists, item counts and an order of work never go into a goal, a mission packet or
   a setup command that talks to the agents. `sim/suite/scenarios.test.ts` scans for them.
2. Setup states `difficulty normal`, game mode and game rules explicitly (`worldRules()` in `sim/suite/setup.ts`).
   The test world is Peaceful, which turns off blazes, endermen, bartering and explosion damage.
3. Success predicates read only `reached()`, `team.count()`, `team.deaths` and `gameMinutes`. Milestone
   scenarios use `reached()` with the ids in `sim/suite/milestones.ts`; those ids are the contract with lane 5's
   measurement and are renamed there if lane 5 picks other names.
4. Kits and places must exist: `sim/kits.ts` (items are checked against game data) and the `local` manifest.

## Skill scenarios: how a skill gets tested

A skill scenario is a module with a default export (built with `skillScenario({...})` or `defineScenario`) and
an `act(ctx)` function. `act` calls skills **by name through the context**:

```ts
export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill('Miner', 'branch_mine', { ore: 'iron_ore', y: 16, count: 12 })
}
```

- `invokeSkill(agent, name, args?)` resolves with a result: `{ ok: true, out, took }` or
  `{ ok: false, code, detail, took }` with a `FailureCode`. A failing skill is a value, not a throw; the success
  predicate decides what that means.
- If the skill is **not registered** the call throws `SkillUnavailableError` and the run ends as `error` with
  the reason `skill scenario threw: skill "<name>" is not available yet: ...`. That is the expected result for
  every skill scenario until the skill exists.
- The runner builds the invoker per run from `RunServices.createSkillInvoker(bodies)`. The default
  (`unavailableSkillInvokerFactory`) answers "not available yet". Task S1 (lane 3) replaces it with one that looks
  the name up in the body's skill registry, validates `args` with the skill's zod schema and runs
  `skill.run(ctx, args, signal)` for that agent's body; wire it in `createDefaultServices()` in
  `sim/runner/services.ts`. Nothing in the scenarios changes.
- **Skill lanes**: when your skill lands, open its scenarios, check the skill name and argument names against
  your zod schema and fix them in the scenario (the names here are the ones in `docs/dragon/04-skills.md` with
  provisional arguments), run the scenario until it passes, then measure its success rate over 10 or more runs.
  The scenario files in your folder are yours.

### Verdicts that are not an item count

Predicates cannot see positions, dimensions or mobs, so `act` checks those over RCON (ground truth, not the
bot's view) and hands the agent one `barrier` item (the marker) when the condition holds; the predicate is
`markerReached`. Helpers: `countEntities`, `isInDimension`, `isInArea`, `markPassed` in `sim/suite/marker.ts`.
Mobs and targets summoned by a scenario carry the tag `e1-target` (`summonRow`, `standsAt`) so counts are exact.

### Long-running skills

`act` may loop until `signal.aborted` (the run ends when the predicate turns true or the timeout passes). Put a
`clock.sleep` in the loop.

## Places

`sim/worlds/local.json` holds the places for the local test world (seed `-4172144997902289642`), with a note on
how each was found. Lane 2 (task P4) owns the manifest format and will add seeds and generated templates; when
they do, keep these names so the scenarios keep working.
