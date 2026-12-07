# World templates

A world template is a generated Minecraft world plus a manifest. Scenarios name the template
(`world: 'seed-42'`) and start agents at its recorded places; the world folder itself is not in git.

```text
sim/worlds/<id>.json     manifest (in git)
worlds/<id>/             generated world folder (ignored by git)
```

## Manifest

```json
{
  "folder": "worlds/seed-42",
  "seed": 42,
  "mcVersion": "1.21.4",
  "generatedAt": "2026-12-06T20:00:00.000Z",
  "places": {
    "stronghold": { "x": 1712, "z": 768, "dimension": "overworld" },
    "fortress": { "x": -80, "z": 192, "dimension": "the_nether" },
    "bastion": { "x": -336, "z": 752, "dimension": "the_nether" },
    "village": { "x": 656, "z": -304, "dimension": "overworld" }
  },
  "pregen": [{ "x": 1712, "z": 768, "radiusChunks": 4, "dimension": "overworld" }]
}
```

- `folder` is relative to the repository root. The scenario runner clones it into a run's
  `server/world`.
- `places` come from `/locate` on the generated world. `village` is the nearest of the five village
  biome types; the others are the nearest stronghold, fortress and bastion.
- `pregen` pre-loads a square of chunks around each place with `/forceload`, so the first minutes of
  a scenario do not generate terrain. Vanilla allows at most 256 chunks per command; the builder
  batches the squares into 16-chunk commands to stay under the RCON reply timeout. Paper + Chunky
  can replace this later for full-map pre-generation.
- `seed` is absent only in hand-made manifests such as `local.json` (the `world-backup` test world).

## Current templates

| id         | seed | stronghold    | fortress   | bastion      | village     |
| ---------- | ---: | ------------- | ---------- | ------------ | ----------- |
| `seed-42`  |   42 | [1712, 768]   | [-80, 192] | [-336, 752]  | [656, -304] |
| `seed-777` |  777 | [-432, -1568] | [304, 64]  | [-176, -240] | [608, 352]  |

All four places of both templates are within 1,905 blocks of the origin; the Nether places are
closer than 310 blocks.

## Build a template

Java 21 and `server/server.jar` (or another 1.21.4 server jar) are required. Stop the live server
first: the builder starts its own server on ports 25577 (game) and 25578 (RCON) and refuses to run
if either is busy.

```bash
npx tsx src/cli/worlds.ts build seed-42 --seed 42
```

It creates a throwaway server under `worlds/.build/<id>/`, generates the world from the seed,
records the places, pre-generates their chunks, stops the server, moves the world to
`worlds/<id>/` and writes `sim/worlds/<id>.json`. On failure the build folder and its server log
are kept for inspection. Use `--force` to replace an existing template.

If the manifest already has a seed, `--seed` can be omitted. Other options: `--radius`,
`--game-port`, `--rcon-port`, `--jar`, `--keep-build`.

## Check that a template reproduces

```bash
npx tsx sim/checks/world-template-check.ts seed-42
```

The check rebuilds the template from its seed into a temporary folder and compares every recorded
place with the manifest. It prints one `RESULT` line and exits non-zero on a mismatch. This is the
P4 acceptance check until the scenario runner (P5) can run skill scenarios.
