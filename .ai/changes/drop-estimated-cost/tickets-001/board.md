# Board — Drop the estimated cost

change: drop-estimated-cost · board: main · caps: soft 10000 · hard 20000 tokens · history: wal.md

## Goal

Drop the pricing.json estimated cost (server, API, web, tests, README); keep Claude Code's recorded cost and the per-call token split.

## Facts

## Decisions

- 2026-12-08 orchestrator: mode: light
- 2026-12-08 orchestrator: commit: one
- 2026-12-08 orchestrator: test plan: no
- 2026-12-08 orchestrator: per-call token split (tok records, Output/Result/Total/Total+In): keep it
- 2026-12-08 orchestrator: per-agent cost cells (By agent Est. column, agent Cost (estimated) tile): drop them
- 2026-12-08 orchestrator: recorded cost labels (Rec., Cost (recorded by Claude Code), Recorded cost) stay as they are
- 2026-12-08 orchestrator: old WAL/target logs: no migration; the estimate was never stored, it was computed on read
- 2026-12-08 orchestrator: out of scope: per-call token split, recorded cost logic, the wal-hook plugin
- 2026-12-08 orchestrator: follow-ups: 1 taken (PRICED rename, fixed in T1 rework), 0 left

## Tickets

<!-- tickets:start — rendered by board.py refresh -->
| id | status | phase | holder | needs | tags | title |
| -- | ------ | ----- | ------ | ----- | ---- | ----- |
Closed: T1 done · T2 done · T3 done · T4 done
<!-- tickets:end -->

## Log

- 2026-12-08 17:46 orchestrator: T3 done: README drops the estimated cost bullet; recorded cost bullet reworded
- 2026-12-08 17:47 orchestrator: T1 done: server and API drop Pricing/costOf/StatRow.cost; pricing.json deleted
- 2026-12-08 17:48 orchestrator: T2 done: web UI drops the Est. column and the estimated cost tiles
- 2026-12-08 17:52 orchestrator: T4 changes: 3 majors (lint in usage.test.ts, agent row span, README line 213); T1-T3 reopened
- 2026-12-08 17:52 orchestrator: T3 done again: README:213 drops cost from agent rows
- 2026-12-08 17:52 orchestrator: T2 done again: agent detail row span is COLS.length + 3
- 2026-12-08 17:52 orchestrator: T1 done again: lint fixed in usage.test.ts, PRICED renamed NO_COST
- 2026-12-08 17:55 orchestrator: T4 approve: all findings fixed; check, lint, test green
- 2026-12-08 19:20 orchestrator: manual 1.5 passed (user check)
