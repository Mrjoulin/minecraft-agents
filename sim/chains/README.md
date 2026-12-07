# Chained runs (E3)

L2 milestone chains and L3 full-run attempts over the measured milestones M0–M8
([01 §1.3](../../docs/dragon/01-goal-and-game-plan.md#13-milestones-we-measure)). Everything in
this folder is Game Master measurement tooling; nothing here reaches an agent.

```bash
npm run chain
```

Plays the dragon chain (`dragon-l2`) with the current best stage player, stores the chain result
under `logs/chains/dragon-l2/` and prints the per-milestone success table over every stored result
of that chain — the nightly L2 report. Aggregation never counts a Game Master assist as success
([05 §5.5.5](../../docs/dragon/05-task-graph.md)): an assisted stage is an attempt, not a success.

## Status: temporary player

Until the scenario runner (P5) and the skills exist, every stage is played by
`createAssistPlayer()` — an explicit Game Master assist, logged as `gm.assist`. The success rates
are therefore honestly 0 % until the checkpoint-based stage player from E1 replaces it
(`StagePlayer.play(stage, handoff)` is the seam).

## Files

- `chain.ts` — schemas and the dragon chain config
- `runner.ts` — runs stages back to back, stops at the first failure, refuses assists in L3
- `assist-player.ts` — the temporary Game Master assist player
- `report.ts` — per-milestone aggregation and the markdown table
- `run-chain.ts` — the nightly entry
