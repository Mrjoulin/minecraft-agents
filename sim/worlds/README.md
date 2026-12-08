# World templates

A world template is a generated Minecraft world plus a manifest. Scenarios name the template
(`world: 'seed-42'`) and start agents at its recorded places; the world folder itself is not in git.
A batch can also replace the scenario's world (`npm run sim -- batch <scenario> --worlds pool:good`), so
one scenario runs across a **pool** of vetted worlds.

```text
sim/worlds/<id>.json       manifest (in git)
sim/worlds/candidates.json seeds that were considered, their source and screening result (in git)
worlds/<id>/               generated world folder (ignored by git)
worlds/.screen/            results of screenings (ignored)
```

## Manifest

```json
{
  "folder": "worlds/pool-9",
  "seed": "8363883376303312479",
  "mcVersion": "1.21.4",
  "generatedAt": "2026-12-08T12:00:00.000Z",
  "tags": ["pool:good"],
  "stats": { "village": 80, "stronghold": 1506, "fortress": 328, "bastion": 311 },
  "places": {
    "spawn": { "x": 0, "z": 0, "dimension": "overworld" },
    "camp": { "x": 0, "z": 0, "dimension": "overworld" },
    "forest": { "x": -12, "z": 0, "dimension": "overworld" },
    "nether-entry": { "x": 0, "y": 36, "z": 0, "dimension": "the_nether" },
    "end-arrival": { "x": 100, "y": 49, "z": 0, "dimension": "the_end" },
    "stronghold": { "x": 1472, "z": 320, "dimension": "overworld" }
  },
  "pregen": [{ "x": 1472, "z": 320, "radiusChunks": 4, "dimension": "overworld" }]
}
```

- `folder` is relative to the repository root. The scenario runner clones it into a run's
  `server/world`.
- `seed` is the Minecraft seed as **decimal text**: seeds are signed 64-bit integers and overflow JS
  numbers (`8363883376303312479` is above 2^53). Old manifests with an integer seed still load and are
  normalised to text. It is absent only in hand-made manifests such as `local.json` (the `world-backup`
  test world, seed -4172144997902289642).
- `tags` choose worlds for `--worlds`: `pool:good` (screened for test runs), `pool:control` (generated
  worlds that were not screened, to check that a result does not depend on a good map).
- `stats` are straight-line distances in blocks from the world spawn to each structure the builder found
  (`village`, `stronghold`, `ruined-portal`, and `fortress`, `bastion` measured in Nether blocks from the
  Nether point under spawn, `spawn / 8`), and `forest` from spawn.
- `places` are where scenarios start. See "Places" below.
- `pregen` pre-loads a square of chunks around each place with `/forceload`, so the first minutes of a
  scenario do not generate terrain. Vanilla allows at most 256 chunks per command; the builder
  batches the squares into 16-chunk commands to stay under the RCON reply timeout. Paper + Chunky
  can replace this later for full-map pre-generation.

## Places

Every generated world records the start places of the milestone scenarios
(`sim/scenarios/milestones/`), so any of them can start in it. A batch refuses a scenario/world
combination whose manifest lacks a place the scenario starts at.

| place           | what it is                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spawn`/`camp`  | The overworld spawn, read from the server (a marker summoned at the console position). Dry land is part of screening. Surface teleport: no `y`.                                             |
| `forest`        | A dry forest spot near spawn. `locate biome #minecraft:is_forest` and `is_taiga` give centres; a 128-block surface scan (2-block grid) picks the cell with the most trunks and no water.    |
| `nether-entry`  | A standable floor in the Nether column at spawn / 8 (feet `y` recorded), found by scanning the column over RCON; nearby columns are tried when the first is solid. Not a lava or air floor. |
| `end-arrival`   | The End's obsidian platform at `100, 48, 0` (feet `y` 49). A fresh End has none until a player arrives through the portal, so the builder places the blocks the game would and checks them. |
| `stronghold`    | `locate structure minecraft:stronghold` from spawn.                                                                                                                                         |
| `village`       | `locate structure #minecraft:village` from spawn: the nearest of all village types.                                                                                                         |
| `fortress`      | `locate structure minecraft:fortress` in the Nether, from the Nether point under spawn.                                                                                                     |
| `bastion`       | `locate structure minecraft:bastion_remnant` in the Nether, from the same point.                                                                                                            |
| `ruined-portal` | `locate structure #minecraft:ruined_portal` from spawn (stats and screening output only, no start place).                                                                                   |

The pure decisions (parsing, the Nether floor choice, the forest cell, distances) are in
`place-rules.ts` and unit-tested; `probes.ts` sends the RCON commands; `survey.ts` and `places.ts` put
them together.

## The pool

`--worlds pool:good` runs in the eleven screened worlds below; `--worlds pool:control` in two plain seeds.
Distances are blocks from the world spawn (Nether ones: Nether blocks from the Nether point under spawn,
spawn / 8) as the builder measured them; `forest` is the distance to the forest start place. The sources
are the pages the seed was listed on (`candidates.json` holds the claims, none of which are trusted:
every number here was measured on our own 1.21.4 server).

| id         | seed                   | village | stronghold | fortress | bastion | forest | source                                          |
| ---------- | ---------------------- | ------: | ---------: | -------: | ------: | -----: | ----------------------------------------------- |
| `pool-1`   | `2141285828002996603`  |     122 |      1,410 |       65 |     207 |     32 | seeds.gg/speedrun                               |
| `pool-2`   | `-5321749643246355024` |      58 |      1,852 |      182 |     200 |     41 | minecraft-guides.com 1.21 speedrun              |
| `pool-3`   | `382008044140127510`   |     129 |      1,824 |      117 |     205 |    144 | minecraft-guides.com 1.21 speedrun              |
| `pool-4`   | `7311929229522424735`  |     148 |      1,811 |      132 |     163 |     44 | minecraft-guides.com 1.21 speedrun              |
| `pool-5`   | `6627297546038352353`  |     167 |      1,619 |      247 |      86 |    166 | minecraft-guides.com 1.21 speedrun              |
| `pool-6`   | `-7893346438124821455` |     136 |      1,715 |      209 |     320 |     57 | seeds.gg/speedrun                               |
| `pool-7`   | `-5036816581863574063` |     187 |      1,630 |      204 |     149 |     10 | minecraft-guides.com 1.21 speedrun              |
| `pool-8`   | `1263696633930655048`  |     107 |      1,746 |      319 |     200 |    106 | random                                          |
| `pool-9`   | `8363883376303312479`  |      80 |      1,506 |      328 |     311 |     12 | xgamingserver.com speedrun seeds                |
| `pool-10`  | `47849012232314`       |      72 |      1,875 |      345 |     253 |    302 | mcseedview.com speedrun seeds 2026              |
| `pool-11`  | `6391130274229160289`  |     182 |      1,744 |      345 |     302 |    139 | issue 172 (probed by a teammate)                |
| `seed-42`  | `42`                   |     752 |      1,906 |      206 |     822 |     46 | control, no spawn dry land: has no `camp` place |
| `seed-777` | `777`                  |     703 |      1,626 |      311 |     298 |     47 | control                                         |

`pool-1` to `pool-10` are the ten best-scoring seeds that passed the screening and could be built; `pool-11`
was added on request and passes the same limits (it ranks eleventh). Spare seeds that passed are in
`candidates.json` with `worldId: null`. Two things to know about the pool:

- **The limits were relaxed.** The first plan (stronghold 1,500; fortress and bastion 300; village 200) passed
  1 of 44 candidate seeds and none of 240 random seeds, so the stronghold limit is 2,000 and the fortress and
  bastion limits are 350. With those limits 14 of 285 screened seeds pass: 10 of the 33 seeds from lists, 3 of 251 random
  seeds and the seed from issue 172. Random seeds pass about once in a hundred, which is why most of the pool
  comes from speedrun lists.
- **Village distances come from five queries.** `locate structure #minecraft:village` returned a savanna
  village 454 blocks away for a seed that has a plains village 182 blocks away, so the screening asks for each
  village type and takes the nearest.
- **The End island is not the same everywhere.** The platform is always at 100, 48, 0, but the island around it is
  seed dependent: in `pool-1` end stone stands at 97, 49, 0, west of the platform, where `local` has air.
  `destroy-crystals` and `dragon-from-end-arrival` expect that air gap, so they are tagged `world:fixed` and stay in
  `local`. A scenario that bridges away from the platform has to read the terrain instead of assuming it.
- **`seed-42` has no `camp`.** Its spawn is in water, so milestone scenarios that start at `camp` are refused for
  it (the control worlds are built with `--lenient`, which publishes what can be recorded). `pool-6`'s first pick, the random seed
  `-2195295318582791963`, passed screening but has no standable Nether floor with room within 72 blocks
  of the portal exit, so the next seed took the id.

## Build a template

Java 21 and `server/server.jar` (or another 1.21.4 server jar) are required. The builder starts its own
server on ports 25577 (game) and 25578 (RCON) by default and refuses to run if either is busy (pass
`--game-port` and `--rcon-port` to use others).

```bash
npx tsx src/cli/worlds.ts build pool-9 --seed 8363883376303312479 --tag pool:good
```

It creates a throwaway server under `worlds/.build/<id>/`, generates the world from the seed, records the
places and distances, pre-generates their chunks, stops the server, moves the world to `worlds/<id>/` and
writes `sim/worlds/<id>.json`. The build fails (and the build folder and its server log are kept) if
the world has no dry spawn, no dry forest spot, no Nether floor under spawn or a missing structure. Use
`--force` to replace an existing template. If the manifest already has a seed (and tags), `--seed` and
`--tag` can be omitted. Other options: `--radius`, `--jar`, `--keep-build`.

`worlds/` is not in git. After a fresh checkout, build every manifest whose folder is missing:

```bash
npx tsx src/cli/worlds.ts build-missing
```

The nightly workflow runs it and keeps `worlds/` next to the server.

## Screen seeds

```bash
npx tsx src/cli/worlds.ts screen 8363883376303312479 -5036816581863574063 --parallel 2 --game-port 27000 --rcon-port 27001
npx tsx src/cli/worlds.ts screen --candidates --parallel 2   # the seeds of candidates.json without a result
```

A throwaway server per seed (no template is published; the server folder is deleted) generates the world,
then the command measures spawn and the structures and prints one JSON line per seed:
`{"seed", "spawn", "spawnDry", "stats", "verdict": {"pass", "failures", "score"}, "seconds", "error"}`. Lines
are also appended to `worlds/.screen/results-<time>.jsonl`, and `--candidates` writes each result into
`candidates.json`. With `--parallel n`, lane `i` uses ports `+2i`. A seed takes about 10 s.

The verdict (`screen-score.ts`, `SCREEN_LIMITS`): spawn on dry land, a village within 200 blocks of spawn,
the stronghold within 2,000, the fortress and the bastion each within 350 blocks of the Nether point under
spawn. The score is the sum of the distances as a share of their limits (lower is closer); passing seeds
are built best first.

## Check that a template reproduces

```bash
npx tsx sim/checks/world-template-check.ts seed-42
```

The check rebuilds the template from its seed into a temporary folder and compares every recorded
place with the manifest. It prints one `RESULT` line and exits non-zero on a mismatch.
