---
change_id: session-explore-speed
title: Make picking sessions and filtering Events feel instant on real data
status: archived
created: 2026-12-09
updated: 2026-12-10
archived_at: 2026-12-10T08:03:52Z
---

## Notes

Speed up exploring sessions: lag when picking sessions (Sessions stats, usage/cost built from target files via sessions.ts / session-view.ts, LRU of 8) and when changing Events tab filters (server query over WAL index, wal-index.ts). Goal: interactions feel instant on real data (803 sessions, 1.5 GB transcripts, 317 MB targets). No fixed numeric budget; measure baseline first, then fix the biggest costs. Also consider persisting per-session cost/token summary at a higher level (session list or index) instead of rereading targets.
