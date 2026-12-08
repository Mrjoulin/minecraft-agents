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

## Skill argument shapes

**The real skills are the source of truth.** A skill's name and its zod `args` schema are whatever the lane that
built it merged; SimBody (`sim/simbody/skills/`) and these scenarios follow them, not the other way round. When a
skill lane changes a schema, it fixes the scenario call and the SimBody spec in the same pull request. The table
lists every skill that exists on a lane branch (checked 2026-12-06: S1 prototype skills on `s1-skill-runtime`, S2
`s2-survival`, S6 `s6-melee-combat`, S7 `s7-ranged-combat`, S10 `s10-piglin-barter`, S12 `s12-end-fight`, S4
`s4-crafting`, PR #57).

| Skill (lane)                                               | Real arguments                                               | Scenario call                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------- |
| `go_to` (S1)                                               | `{ position: {x,y,z}, range?, timeoutMs? }`                  | `{ position, range }`; `y` from `positionAtOwnLevel`       |
| `collect_logs` (S1)                                        | `{ count, options?: { anchor?, shouldStop? } }`              | `{ count }`                                                |
| `deposit`, `withdraw` (S1)                                 | `{ position, pattern, count }`                               | not called by a scenario                                   |
| `read_chest` (S1)                                          | `{ position, pattern }`                                      | not called                                                 |
| `give` (S1)                                                | `{ name, pattern, count }`                                   | not called                                                 |
| `approach_player` (S1)                                     | `{ name, range?, timeoutMs? }`                               | not called                                                 |
| `follow_entity` (S1)                                       | `{ id, ms }`                                                 | not called                                                 |
| `craft_planks`, `build_cells`, `craft_and_place_door` (S1) | `{ count }`, `{ cells, options? }`, `{ chest, table, door }` | `craft-planks` calls `body.craftPlanks` directly           |
| `eat` (S2)                                                 | `{}`                                                         | `{}`                                                       |
| `equip_best` (S2)                                          | `{}`                                                         | `{}`                                                       |
| `sleep` (S2)                                               | `{}`                                                         | not called                                                 |
| `flee` (S2)                                                | `{ from?: {x,y,z} }`                                         | `{ from }` with the lava position (`positionBeside`)       |
| `fight` (S6)                                               | `{ id }` (entity id)                                         | `{ id }` from `nearestEntityId(body, ['zombie'], 32)`      |
| `retreat` (S6)                                             | `{ id }`                                                     | not called                                                 |
| `shoot` (S7)                                               | `{ entityId }` or `{ position }`                             | `{ entityId }` of the nearest `armor_stand`                |
| `destroy_crystal` (S12)                                    | `{ crystalId }` (entity id)                                  | `{ crystalId }` of the nearest `end_crystal`               |
| `barter` (S10)                                             | `{ piglinId }` (one ingot per call)                          | `{ piglinId }` of the nearest `piglin`, one call per ingot |
| `find_fortress` (S10)                                      | `{ direction?: 'north' \| 'south' }`                         | `{}`                                                       |
| `craft` (S4)                                               | `{ item, count }`                                            | `{ item, count }`                                          |
| `smelt` (S4)                                               | `{ item, count }`; `item` is the product, coal is the fuel   | `{ item, count }`                                          |
| `throw_eye` (S11)                                          | `{}`; one throw, logs its heading, picks the eye up          | `{}`                                                       |
| `triangulate` (S11)                                        | `{}`; needs two logged throws 200+ blocks apart              | `{}`                                                       |
| `open_end_portal` (S11)                                    | `{}`; walks to the estimate, digs down, fills the frames     | `{}`                                                       |

Entity ids come from the agent's own body at the moment of the call (`sim/suite/skill-args.ts`), never from a
fixed number: a scenario that summons mobs finds them the way an agent would.

### Provisional skills

**Provisional: skill lanes may change, keep SimBody and scenarios in step.** These catalogue skills have no real
skill on any lane branch yet. Scenarios and SimBody (`sim/simbody/skills/`) share one shape for each, so a
scenario written today runs on SimBody and later on the real skill. Quantities are `count`, never `n`. When a lane
lands one of them, that pull request changes the real schema, the SimBody spec, the scenario calls, this table and
`sim/suite/provisional-shapes.ts` together (its test fails when a scenario call drifts from the table).

| Skill (lane)                                  | Shared arguments                                              | Scenario call                        |
| --------------------------------------------- | ------------------------------------------------------------- | ------------------------------------ |
| `explore` (S5)                                | `{ target, radius? }`, `target` is a place or feature         | `{ target: 'village', radius: 700 }` |
| `return_to` (S5)                              | `{ place }`, a known place name                               | `{ place: 'test-area' }`             |
| `place_block`                                 | `{ item, position? }`                                         | not called                           |
| `use_portal`                                  | `{}`, the portal the agent stands at                          | `{}`                                 |
| `mine_block` (S3)                             | `{ block, count }`                                            | `{ block: 'stone', count }`          |
| `branch_mine` (S3)                            | `{ ore, count, y? }`, `ore` is `coal`/`iron`/`gold`/`diamond` | `{ ore: 'iron', y, count }`          |
| `dig_down_safe` (S3)                          | `{ y }`                                                       | `{ y }`                              |
| `fill_bucket` (S3)                            | `{ liquid }`, `water` or `lava`                               | not called                           |
| `hunt` (S8)                                   | `{ animal, count }`                                           | `{ animal: 'cow', count }`           |
| `shear` (S8)                                  | `{ count }`, sheep to shear                                   | `{ count }`                          |
| `farm_crops` (S8)                             | `{}`                                                          | `{}`                                 |
| `kill_blaze` (S10)                            | `{ blazeId }`, locally observed target                        | `{ blazeId }`                        |
| `kill_enderman` (S10)                         | `{ count }`, mobs to kill                                     | `{ count }`                          |
| `build_portal_obsidian`, `cast_portal_bucket` | `{}`                                                          | `{}`                                 |
| `fight_dragon` (S12)                          | `{}`                                                          | `{}`                                 |
| `survive_night` (S2)                          | `{}`; returns at dawn                                         | `{}`                                 |

`dig_down_safe` and `survive_night` exist only in the catalogue; SimBody has no spec for them yet. `pillar_up` has
no shape yet because no scenario calls it.

## Places

`sim/worlds/local.json` holds the places for the local test world (seed `-4172144997902289642`), with a note on
how each was found. Lane 2 (task P4) owns the manifest format and will add seeds and generated templates; when
they do, keep these names so the scenarios keep working.
