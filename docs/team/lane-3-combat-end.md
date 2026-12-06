# Lane 3: Combat, survival and the End

Brief for the agent of lane 3. Start it with: "Read `docs/team/lane-3-combat-end.md` and work
through it." The team rules are in [README.md](README.md); they apply to every task below.

You own the body's core (the skill runtime everyone builds on) and the skills on the critical
path: survival, combat, the bow, the Nether fights and the dragon fight.

## Read first

- [AGENTS.md](../../AGENTS.md) (especially the Mineflayer pitfalls), [CODE_GUIDELINES.md](../CODE_GUIDELINES.md)
- [04 Skills](../dragon/04-skills.md): skill contract (§4.1), executor chains, your catalogue rows
- [02 Architecture §2.2](../dragon/02-architecture.md#22-layered-agent-runtime): reflexes and priority chains
- [09 Game mechanics](../dragon/09-game-mechanics.md) §9.2 (dragon fight) and §9.4 (Nether)
- [S0 report](../spikes/S0-report.md) and `sim/spikes/`: what a bot was already shown to do
- `src/contracts/skills.ts`, `body.ts`; all of `src/body/`

## Tasks, in order

"Done when" for each task is in the [task graph](../dragon/05-task-graph.md#51-task-list).

| #   | Task    | What                                                   | Waits for           | Notes                                                                                                                                                                                             |
| --- | ------- | ------------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **S1**  | Skill runtime and executor                             | —                   | **Lands in 3–4 days; lanes 2, 4 and 5 wait for it.** First PR: executor, skill registry, `src/body/skills/<area>/` layout, existing skills moved unchanged. Pre-emption and chains in a second PR |
| 2   | **S2**  | Survival: eat, equip best, flee, shelter or sleep      | S1                  | `src/body/skills/survival/`; this is the reflex chain that pre-empts other skills                                                                                                                 |
| 3   | **S7**  | Bow and arrows                                         | S1, S0 (done)       | `src/body/skills/ranged/`; move hawkeye from `sim/spikes/` into the body                                                                                                                          |
| 4   | **S6**  | Melee with shield and retreat                          | S2                  | `src/body/skills/combat/`: `fight`, `retreat`                                                                                                                                                     |
| 5   | **S12** | The End: crystals, perching, the dragon, void safety   | S6, S7, S0          | `src/body/skills/end/`; start from the End-arrival checkpoint in sprint 4, before S10. Needs `pillar_up` from lane 2 (S5) for caged crystals                                                      |
| 6   | **S10** | Nether: find a fortress, kill blazes, barter, endermen | S6, S7, S9 (lane 2) | `src/body/skills/nether/`; from the Nether checkpoint                                                                                                                                             |

## Files

You own `src/body/` except the skill areas of lane 2 (`mining`, `navigation`, `food`, `portal`,
`stronghold`) and lane 5 (`crafting`); `sim/spikes/`; your scenarios. Other lanes add one registry
line per skill area; review their PRs that touch the body core quickly, because they are blocked
until you do.

## Things already learned

- **Dragon:** 200 health; every part except the head takes `damage / 4 + 1` (plain hits did ~3
  each in the spike); arrows do nothing while it perches; 50 damage during one perch makes it take
  off; each live crystal within 32 blocks heals it.
- **Crystals:** hawkeye hit them, about 8 s per shot; the simple low-arc aim missed. Two are caged
  and need pillaring up.
- **Beds:** 33 damage to our bot at 3 blocks, 20 at 5; keep 5+ blocks away or stand behind cover.
  A bed hurts the dragon only when the blast reaches the head as it lands. Test it on a live,
  landing dragon, not a NoAI one. In 1.21.4 the dragon circles down slowly before landing.
- **Bartering** worked 4 of 4; prefer using the ingot on the piglin over tossing it; wear one gold
  armour piece; ~15 gold per pearl. A bot that tosses an item and stays close picks it up again.
- Peaceful turns off blazes, endermen, bartering and explosion damage; set `difficulty normal`.
- Read health over RCON in tests; `bot.health` did not change in the first bed spike.
- Under ESM, hawkeye's plugin is `module.default`.
- Leave a `hooks` field in the skill context for persona effects (lane 4 defines the general hook
  contract in week 1); a refusal returns `REFUSED`.

## After each task

Open the PR to `main` with the task ID, the scenario and its success rate over at least 10 runs
once P5/P6 exist (before that, a check script and how many times it passed). Write new game facts
into doc 09 and new pitfalls into AGENTS.md in a separate `docs:` PR.
