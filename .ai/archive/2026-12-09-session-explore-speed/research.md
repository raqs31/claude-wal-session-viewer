---
date: 2026-12-09T15:15:00+01:00
researcher: Claude (Opus 5.5)
git_commit: a2c216c
branch: chore/repo-clean-2026-12-09
repository: claude-wal-session-viewer
topic: "Why picking sessions and changing Events filters lag on real data, and where the time goes"
tags: [research, performance, sessions, wal-index, observer, discovery, target]
status: complete
last_updated: 2026-12-09
last_updated_by: Claude (Opus 5.5)
last_updated_note: "Added follow-up research for CPU profile and event-loop delay on real data"
---

# Research: lag when picking sessions and filtering Events

**Date**: 2026-12-09T15:15:00+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: a2c216c
**Branch**: chore/repo-clean-2026-12-09
**Repository**: claude-wal-session-viewer

## Research Question

The operator sees lag (b) when picking sessions (Sessions stats, usage/cost) and (c) when changing Events tab
filters. Goal: interactions feel instant on real data. No fixed numeric budget. Measure the baseline, find the
hot spots, and note how cost/token data could live at a higher level than the per-session target.

## Summary

Measured on the real data (803 sessions, 454 targets, 1.5 GB transcripts, 317 MB targets; the biggest target is
35 MB). The warm, steady-state paths are mostly fast (5-120 ms). The lag the operator feels comes from five places:

1. **Cold open of a target parses the whole file** — 1.4-1.6 s per big session for `/session`, 1.7 s for
   `/events`; 3.9 s for an 8-session `/usage`; 7.3 s for 5 big sessions in `/events`. The store and the Events
   index each keep their own reader, so one session is parsed twice (`target.ts:165-180`, `sessions.ts:47`,
   `wal-index.ts:197`).
2. **Text search `q` re-reads every candidate row from disk** — 1.3-4.0 s on 5 big sessions, with no cache between
   keystrokes (`wal-index.ts:559`, `:315-331`).
3. **Latency spikes of ~100-240 ms on cheap requests** — a 5 ms query randomly took 92, 217 and 240 ms. Something
   blocks the event loop: candidates are the 1 s build loop (`wal-server.ts:466-480`, which calls
   `discovery.list()` and syncs every session), the 250 ms stream tick, GC at ~780 MB RSS, or `syncAll` in handlers.
   Not yet profiled.
4. **The session list costs 270-410 ms warm** (`/sessions`, 341 KB) and the page polls it every 5 s; the build loop
   and `/observer` call the same `discovery.list()` (`discovery.ts:373-389`).
5. **Server start replays all 454 targets** — 2.5 min before the observer is idle. Picks during that window hit
   unbuilt targets.

Cost and tokens live only per session, in `{k:'cost'}` / `{k:'use'}` records of each target. Nothing above the
session (list, project, global) holds them; `/usage` sums the picked sessions in memory per request.

## Baseline measurements (real data, warm page cache)

Server: `node scripts/wal-server.ts --port=7799` on `~/.claude/projects`. Times are curl `time_total`.
B1-B8 are the eight largest targets (35, 30, 29, 25, 25, 21, 20, 18 MB).

| Action | Cold | Warm |
| --- | --- | --- |
| Startup: observer replays 454 targets | 2 min 33 s | — |
| `/sessions` (341 KB list) | 4.99 s | 0.27-0.42 s |
| `/session?id=B1` (235 KB view) | 1.58 s | 0.02-0.29 s (jitter) |
| `/session?id=B2` | 1.41 s | 0.35 s |
| `/usage` 3 sessions (1 cold) | 1.07 s | 0.30 s |
| `/usage` 8 sessions (5 cold) | 3.87 s | 0.60 s |
| `/events` 1 big, first page | 1.69 s | 0.19 s |
| `/events` 1 big, `cat=tool` / `sort=tot` / `min_tok=2000` | — | 0.04 / 0.09 / 0.01 s |
| `/events` 1 big, `q=error` | — | 1.66 s |
| `/events` 5 big, first page | 7.26 s | 0.22 s |
| `/events` 5 big, `q=error` (3 repeats) | — | 2.85 / 4.03 / 1.28 s |
| `/events` 5 big, `q=zzqqxx` (no hit) | — | 1.52 s |
| `/events` 5 big, `sort=tot` | — | 0.23 s |
| `/events` empty pick (= every session with a WAL) | 8.29 s | — |
| Cheap `/events` repeated 15× | — | 3-18 ms, spikes 92 / 217 / 240 ms |

Server RSS: 120 MB at start, 266 MB after the replay, 732-784 MB after 8 stats picks + 5 indexes.
Idle CPU after the replay: 2.8 %.

## Detailed Findings

### Target read (cold open) — the biggest cost of a pick

- `target.ts:165-180` — the reader JSON.parses every line in 1 MB chunks, including the large `ev`/`call` payloads.
- `sessions.ts:57` filters to `STAT_KINDS` only after the parse, so the stats store pays for every `ev`/`call` line.
- The store (`sessions.ts:47`) and the Events index (`wal-index.ts:197`) each create their own reader, so a
  session open in both tabs is parsed twice.
- LRU `OPEN_MAX = 8` in both (`sessions.ts:13`, `wal-index.ts:12-15`); an evicted index is rebuilt from scratch
  on the next `/events` (e.g. a sorted view holds no stream).

### Stats view and usage (pick, steady state)

- `aggregate` (`transcripts.ts:333`) filters and sorts all records on every call; callers `session-view.ts:92`
  (`view`) and `:104` (`usage`). `records()` (`session-view.ts:48-52`) rebuilds the array each time.
- `sessionTick` (`wal-server.ts:251-260`) recomputes `view` + `JSON.stringify` per client per moved session; no
  cache keyed on (session, version, scope). Usage stream re-aggregates every picked session when one moves
  (`wal-server.ts:243-249`).
- Each frame ships the whole series (`session-view.ts:92-94`), ~235 KB for a big session, up to ~4 frames/s for a
  live session (250 ms tick).
- Per-agent rows refetch `/session?scope=agent:X` on every stamp change (`useSession.ts:89`, `SessionStats.tsx:231`).
- `/session`, `/usage*`, `/session-stream` each run `syncAll` (observer sync, 150 ms budget) on the request
  (`wal-server.ts:752`, `:767`; `observer.ts:983-987`). One pick opens `/usage` + `/usage-stream` + `/session` +
  `/session-stream` (`App.tsx:70`, `useSession.ts:33`, `:52`).

### Events query (filter change)

- A filter change closes the stream and runs a new `/events` (`useEvents.ts:117-135`, 250 ms debounce). The handler
  runs `syncAll` + `indexes.acquire` first (`wal-server.ts:658-660`).
- The first page is a full scan of all rows of the pick to fill `total`, `counts`, `spans`
  (`wal-index.ts:724-793`). Index-only filters are cheap (10-90 ms measured).
- The cross-session merge picks the best of S sessions per row — O(N × S) (`wal-index.ts:756-770`).
- `q` reads each candidate line from disk, `toString` + `toLowerCase` + `includes` (`wal-index.ts:559`,
  `:315-331`) — the 1.3-4 s cost. Nothing is cached between keystrokes.
- Sorted views scan every page; `q` + cursor collects and sorts all keys (`wal-index.ts:659-722`).
- Empty pick means every session with a WAL (`wal-server.ts:651-656`): 8.3 s.

### Session list and background work

- `discovery.list()` walks every project dir and `statSync`s each transcript and WAL (`discovery.ts:168-198`,
  `:321-324`, `:373-389`). Callers: `/sessions` (page polls every 5 s, `useSessions.ts:5`), `/observer`, the
  build loop every 1 s (`wal-server.ts:466-470`), `/events` with an empty pick, the sweep.
- `SessionMeta` (`shared/api.ts:199-224`) has no cost or token field.

### Client

- `EventTable.tsx:150-154` renders all rows, no virtualization; row keys include `qid`, so every first page
  remounts all rows; `loadOlder` grows the list without a cap (`useEvents.ts`).
- Charts recompute `overTime` / `stack` / `contextPerCall` per frame (`TokensOverTime.tsx:8`, `TurnBars.tsx:8`,
  `ContextOverTime.tsx:9`); uPlot is reused (`UPlot.tsx:239`); off-screen charts unmount (`SessionsTab.tsx:21-31`).
- Client render cost was not measured (no browser run).

## Where cost/token data could live above the session

- Today: `cost-state` in the main transcript → `transcripts.ts:269` → one `{k:'cost'}` record per change in the
  target (`observer.ts:699-707`) → `SessionData.cost` → `recordedCostUsd` / `usage().recorded`.
- Options for the plan:
  - A per-session summary (cost, token totals, request count) kept by the observer as it writes the target, in a
    small sidecar or one summary file for all sessions, read without parsing the target.
  - The same summary as fields of `SessionMeta`, so the list carries cost/tokens and `/usage` over a pick needs
    no target open.
  - Running totals in `SessionData` (updated in `absorb`) instead of `aggregate` per request.

## Code References

- `scripts/target.ts:165-180` — incremental reader; parses every line.
- `scripts/sessions.ts:13`, `:47`, `:57`, `:73` — LRU 8, reader per session, STAT_KINDS filter after parse, eviction.
- `scripts/session-view.ts:23-44`, `:48-52`, `:85-110` — absorb, records(), view, usage.
- `scripts/transcripts.ts:269-271`, `:333` — cost-state parse, aggregate sort.
- `scripts/observer.ts:699-707`, `:822-925`, `:983-987` — cost record, sync, sync budget.
- `scripts/wal-index.ts:12-15`, `:197`, `:315-331`, `:559`, `:659-722`, `:724-793` — LRU, reader, text(), q match, byKey, query.
- `scripts/wal-server.ts:218`, `:243-260`, `:381-389`, `:466-480`, `:644-694`, `:741-792` — idsOf, ticks, build loop, handlers.
- `scripts/discovery.ts:168-198`, `:321-324`, `:373-389` — walk, describe, list.
- `web/src/useEvents.ts:117-135`, `web/src/useSession.ts:33`, `:52`, `:89`, `web/src/components/EventTable.tsx:150-154`.

## Architecture Insights

- The observer is the single writer of targets; the stats store and the Events index are two independent readers
  of the same file with their own LRU of 8.
- Everything runs on one Node event loop: observer sync, the 1 s build loop, the 250 ms stream tick, and request
  handlers. Any synchronous slice shows up as request latency.
- Streams carry full snapshots (stats) or appended rows (events); there are no cached derived views.
- Prior decisions (`.ai/changes/wal-sort-capabilities/plan.md:63`, `:315-317`): no precomputed sort index; each
  sorted page is one full scan, guarded by the bench at 300 ms. `.ai/changes/wal-full-call-content/tickets-001/T1.md:28`:
  no miss cache for transcript offsets unless a test proves the need.

## Current Tests

- Style: two styles. `node:test` + `assert/strict` (`target`, `observer`, `observer-server`, `session-view`,
  `web/src/lib/*`), and script style with a local `check(label, ok)` + `process.exit(fail)` (`sessions`, `query`,
  `usage`). HTTP tests start the server with `scripts/test-server.ts` on a copy of `scripts/fixtures/projects`
  under a temp HOME.
- `scripts/sessions.test.ts` — Sessions endpoints, stream frames, LRU eviction (`:351-364`).
- `scripts/session-view.test.ts` — target view equals the store view per scope (`:447-456`); usage totals (`:464-474`).
- `scripts/query.test.ts` — wal-index query, matcher, lineage, `/events`, sort and cursor (`:923-962`).
- `scripts/usage.test.ts` — `/usage` pick order, unknown ids, stream Last-Event-ID.
- `scripts/target.test.ts`, `scripts/observer.test.ts`, `scripts/observer-server.test.ts` — reader, observer, rebuild.
- Benches (not in `npm test`): `scripts/bench.ts` (5 × 20 MB WALs: build ≤ 30 s, first page ≤ 300 ms, rare `q`
  ≤ 3000 ms, sort ≤ 300 ms, RSS ≤ 600 MB) and `scripts/bench-sessions.ts` (16 MB main + 299 small: `/sessions`
  cold ≤ 500 ms, `/session` cold ≤ 1500 ms, cached ≤ 100 ms). Real data already exceeds these budgets for cold
  `/events` and `q`.

## Historical Context (from prior changes)

- `.ai/changes/wal-sort-capabilities/plan.md:63`, `:315-317` — per-page full scan kept on purpose; no sort index.
- `.ai/changes/wal-sort-capabilities/tickets/T7.md:23` — `npm run bench` is heavy; run it in the phase review, not
  per worker.
- `.ai/changes/wal-sort-capabilities/wal.md:108` — bench passed at 99 ms, 474 MB peak RSS.
- `.ai/changes/wal-full-call-content/test-plan.md:126` — no perf test for large trees (judged too costly).
- Older pipeline decisions (`2026-10-26-wal-observer-pipeline`) were removed from the tree in `a82dd7c`; they are in
  git history at `8301f7a`.

## Related Research

- None in the working tree.

## Open Questions

- What exactly blocks the event loop for 100-240 ms during idle requests? Needs a `--cpu-prof` run of the server on
  real data (build loop, stream tick, GC, `discovery.list()`).
- Why does `/sessions` cost 270-410 ms warm while idle CPU is only 2.8 %? Profile `discovery.list()`.
- Client render cost of a pick and of a filter change was not measured (no browser run).
- Can a 2.5 min startup replay be avoided (persist parser state at `ck`), or only hidden from picks?
- Memory: RSS reached ~780 MB with 8 + 5 big sessions open; any cache added must stay inside the host budget.

## Follow-up Research 2026-12-09T15:35:00+01:00 — CPU profile and event-loop delay

Method: `node --import <preload> scripts/wal-server.ts` on the real data. The preload ran the V8 sampling profiler
(500 µs interval) and dumped one profile per phase on SIGUSR2, and logged `monitorEventLoopDelay` max / p99 every
5 s. Phases: startup replay, 40 s idle with no request, then a burst of pick and filter requests. The 500 µs
profiler adds overhead, so the request times below are slower than the baseline table; the ratios count.

### Event-loop delay (the "random lag")

| Phase | Loop delay max per 5 s | Notes |
| --- | --- | --- |
| Startup replay (~2.5 min) | 0.7-1.1 s, once 9.1 s | The 9.1 s block is the first cold `discovery.list()` + replay |
| Idle, no request at all | 270-610 ms (p99 160-390 ms) | Every 5 s window; any click lands in a stall |
| Pick / filter burst | 4.6-27.6 s | One request blocks every other request and every stream |

So a request that costs 5 ms waits up to ~0.6 s behind background work even when the operator does nothing.
This explains the jitter in the baseline (92 / 217 / 240 ms).

### Idle profile (49 s window, 16.9 s busy = 34 % of one core with no user activity)

- `build` (`wal-server.ts:466`) — 13.6 s of the 16.9 s busy time: the 1 s background loop.
  - `syncAll` → `observer.sync` (`observer.ts:990`, `:822`) — 7.4 s. Per session per tick it runs
    `transcripts` (`observer.ts:710`) → `discover` (`:620`) + `grow` (`:591`), i.e. `readdirSync` of the subagent dir,
    `statSync` and `openSync` of each transcript, `existsSync` via `dirOf` (`wal-server.ts:192`) and `targetFile`
    (`observer.ts:950`). For 803 sessions this is thousands of syscalls per second for sessions that do not change.
  - `discovery.list()` (`discovery.ts:373`) — 5.0 s: `walk` (`:168`, readdir of every project), `describe` (`:333`)
    → `activity` (`:319`, stat of transcript + WAL), `legacyOf` (`:357`), `snapshotsOf` (`:151`). Runs every second
    from the build loop, plus `/sessions` (5 s poll) and `/observer`.
  - `path.join` alone — 2.1 s self time (paths rebuilt per session per tick).
- Garbage collector — 2.4 s.

### Request profile (pick 1 + usage 8 + events 5 + two `q` filters + list; 95 s busy)

- `q` text search — 49.4 s inclusive in the matcher (`wal-index.ts:538`) → `text` (`wal-index.ts:315`) →
  `readSync` 43.5 s. Each candidate row is a separate read from the target; the 1 MB window refills on almost every
  row because rows of 5 sessions are visited interleaved (merge order), so the window thrashes. Plus 5.5 s of
  `buffer.toString` / `slice`.
- Target parse — 16.8 s in `parse` (`target.ts:138`) under `read` (`target.ts:151`): the stats store (`load`,
  `sessions.ts:37`, 13.7 s) and the Events index build (`createWalIndex` → `tail`, `wal-index.ts:105`, `:196`,
  8.5 s) both parse the same files.
- GC — 11.3 s (large parsed `ev` / `call` payloads that the stats store drops at once).
- The build loop kept running during the burst — 9.0 s.

### Ranked causes after profiling

1. **Background build loop does full work every second** (idle 34 % CPU, 270-610 ms stalls). Fix: sync only
   sessions whose transcript / WAL / subagent dir changed (one `stat` of the session dir or an `fs.watch`), and
   cache `discovery.list()` between real changes. Largest effect on "feels instant", and cheapest.
2. **`q` search reads every candidate row from disk, interleaved across sessions.** Fix: scan per session in file
   order (sequential reads), or keep a lowercased text cache per index, or match `Buffer.indexOf` on raw bytes.
3. **Cold target parse, done twice.** Fix: the stats store parses only stat lines (cheap kind check before
   `JSON.parse`); share one reader per session; or read a per-session summary written by the observer.
4. **Everything is synchronous on one loop.** Long requests (seconds) freeze streams and other requests. Fix:
   yield inside long scans, or move the observer / build loop to a worker thread.
5. **Startup replay of 454 targets (2.5 min).** Lower priority once (1) makes idle cheap; could persist the parser
   state at `ck`.

### Profile artifacts

Kept outside the repo (not committed): `/tmp/walprof/{1,2,3,4}.cpuprofile` (startup, idle, requests, shutdown),
`/tmp/walprof/server.log` (event-loop delay log), analyzer `/tmp/walprof-tools/top.py`.
