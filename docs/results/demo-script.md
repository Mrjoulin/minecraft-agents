# Final demo: recording script

The demo is the best chained run (L2, stretch L3) as a video, with the existing overlay
pipeline and the persona reveal at the end. This file is the scene list and the recording
checklist; record it when a chain run with non-zero success rates exists (see
[final-report.md](final-report.md)).

## Before recording

- [ ] `./scripts/reset-world.sh`; server up (`./scripts/start-server.sh`), difficulty Normal.
- [ ] Pick the chain run to film (best per-milestone rates from `logs/chains/dragon-l2/summary.md`).
- [ ] LLM mode per the lane brief: record mode for the filmed run (live batch agreed with the team).
- [ ] Check disk for `recordings/` output; the viewer at `http://127.0.0.1:3100`.

## Scenes

1. **Title card** — `npm run title-card`. One line of context: the goal sentence and nothing else
   (the agents' whole instruction).
2. **The goal, the rules** — overlay text over the empty world: commander + N workers, hidden
   traits and motives, orders only in person, speech by proximity.
3. **The first strategy** — the commander's `plan.strategy` event (version 1) shown in the Plan
   view overlay; narrate that nobody handed it over.
4. **Work and coordination** — 2–3 cuts of workers executing their own step plans; one in-person
   order, one overheard line, one mission report. Keep every cut under 20 s.
5. **A revision** — a `plan.revision` moment (a failure, a believed-done milestone, a refusal) and
   what changed, from the recorded diff.
6. **Milestones** — the M0–M8 progress of the filmed run as an overlay timeline (Game Master view;
   mark any `gm.assist` honestly on screen).
7. **The dragon** — the End fight, crystals then the kill.
8. **The reveal** — the truth table next to the commander's final guesses and the deduction score
   (the `reveal` event), ending on the measured result line.
9. **Numbers** — the per-milestone success table and the ablation table from
   [final-report.md](final-report.md).

## Commands

```bash
npm run record          # capture the run into recordings/ (existing pipeline)
npm run render-overlay  # burn the dashboard overlay onto the raw video
npm run title-card      # scene 1
```

Cut with the usual tooling; keep the whole video under 5 minutes. Never show a raw prompt or a
config: the video shows what the agents saw and did, not what we measured behind the scenes —
the M0–M8 timeline (scene 6) is the one deliberate exception and is labeled as the Game Master
view.
