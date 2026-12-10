# Session explore speed Implementation Plan

## Overview

Make picking sessions and changing Events filters feel instant on real data (803 sessions, 454 targets up to
35 MB). Remove the idle event-loop stalls of the background build loop, make `q` text search read each target
once in file order, and let the stats store skip the parse of lines it never uses.

## Current State Analysis

From `research.md` (baseline table and CPU profile):

- With no request at all, the server stalls the event loop 270-610 ms in every 5 s window. 13.6 s of 16.9 s busy
  time in a 49 s idle window is the 1 s build loop (`wal-server.ts:466-495`): `discovery.list()` every tick (5.0 s)
  and `syncAll` of every session (7.4 s), with `readdir` / `stat` / `open` per session per tick.
- `q` search on 5 big sessions takes 1.3-4.0 s. 43.5 s of a 95 s request profile is `readSync` under `text()`
  (`wal-index.ts:315-331`). The 1 MB window refills on almost every row because row offsets do not follow time
  order inside one target: a replay of the window logic on real targets gave 9,388 and 11,630 refills (~9-12 GB
  read) for two 25-31 MB targets.
- A cold `/session` takes 1.4-1.6 s per big target; `/usage` over 8 picks (5 cold) takes 3.9 s. The stats store
  JSON-parses every target line (`target.ts:138-180`), then keeps only `STAT_KINDS` (`sessions.ts:15`, `:57`); most
  bytes are `ev` / `call` payloads, which also cost 11.3 s of GC in the request profile.

## Desired End State

- An idle server does near-zero work between cold passes; a cheap request never waits behind background work.
- A `q` filter over 5 big sessions returns in well under a second, with exactly the same rows as today.
- A cold pick of a big session returns its stats several times faster than today; RSS is not higher than today.
- The benches guard these numbers, and a real-data before/after run with the research method proves them.

### Key Discoveries:

- The build loop already yields every `SLICE_MS = 50` (`wal-server.ts:159`, `:472-486`); the stall is the
  unsliced `discovery.list()` (`:470`) plus per-session syscalls repeated every second for unchanged sessions.
- Picked and streamed sessions already sync every 250 ms (`wal-server.ts:381-389`), and every handler syncs its
  ids (`:658`, `:752`, `:767`). The 1 s loop only matters for sessions nobody looks at.
- `text()` returns `sourceOf(...)`, a raw suffix of the JSON line (`wal-index.ts:32-38`, `:329`), so a byte match on
  that suffix sees the same characters as the string path.
- `serialize` writes `k` first in every target line; `wal-index.ts:33` already depends on that.
- `observer.built()` (`observer.ts:961-965`) is false for every session that is absorbing, behind or deferred.

## What We're NOT Doing

- No per-session cost/token summary above the session (sidecar or `SessionMeta` field) — deferred; a feature with
  its own format and drift risk.
- No change to the startup replay (2.5 min). Skipping `absorb` (`observer.ts:313-368`) would lose parser state in
  the only writer. Picks during the replay already cost ~150 ms per handler sync.
- No async / yielding `query` and no worker thread — deferred behind the gate in Phase 5.
- No client changes (Events table keys, virtualization): render cost was never measured, and dropping `qid` from
  row keys changes remount behaviour.
- No shared reader between the stats store and the Events index; no `q` text cache or incremental-extension cache.
- No TTL or cache on `/sessions`, `/observer`, the empty-pick `/events` or the sweep: each still calls a fresh
  `discovery.list()`.
- No precomputed sort index (prior decision, `wal-sort-capabilities`).

## Implementation Approach

Measure first, then fix in the order of measured cost. Phase 1 adds the bench cases and records today's numbers.
Phase 2 cuts the idle background work (largest effect on "feels instant", lowest risk). Phase 3 cuts the cold
parse of the stats store. Phase 4 rewrites only the `q` step of the Events query to read in file order. Phase 5
proves the result on real data and decides whether the deferred yielding work is needed.

## Critical Implementation Details

- **State sequencing (Phase 2)** — at start every session is "not built", so the hot set holds all 454 sessions;
  this equals today's behaviour until the replay ends. The 30 s cold pass must not repeat work that the hot set
  already did in the same tick.
- **Sweep input (Phase 2)** — `sweep` (`wal-server.ts:428-458`) must only ever get the full id set of a cold pass.
  Given the hot set, every cold target would look like an orphan and be trashed.
- **Kelvin / dotted I (Phase 4)** — `'K'.toLowerCase()` is `k` and `'İ'.toLowerCase()` is `i̇`; byte-level
  ASCII folding misses both. A line containing bytes `E2 84 AA` or `C4 B0` must take the string path.

## Phase 1: Bench baseline

### Overview

Add the cases that measure what the operator feels, and record today's numbers before any fix.

### Changes Required:

#### 1. Sessions bench

**File**: `scripts/bench-sessions.ts`

**Intent**: Measure event-loop responsiveness from outside the server: send a cheap request (a warm `/session` of a
small session) about 50 times at ~100 ms spacing, once while idle after the build and once while a cold big
`/session` and `/usage` of 8 run. Also time a cold `/usage` over several sessions.

**Contract**: New printed lines `idle loop p99/max`, `loop under pick p99/max`, `/usage cold N`. Budgets are added
with the phases that meet them (Phases 2-3); this phase prints only.

#### 2. Events bench

**File**: `scripts/bench.ts`

**Intent**: Add a common-word `q` case on all 5 sessions (today only a rare word exists), and the same loop-delay
probe while a cold 5-session `/events` runs. Make the synthetic WAL write rows so that file order differs from
time order for part of each target (the shape seen on real data), or the bench cannot show the Phase 4 effect.

**Contract**: New printed lines `q common 5 sessions`, `loop under cold events p99/max`. Existing budgets unchanged.

### Success Criteria:

#### Automated Verification:

- Type check passes: `npm run check`
- Lint passes: `npm run lint`
- Benches run and print the new lines (phase review only, after `free -m` shows ≥ 1.5 GiB): `npm run bench`

#### Manual Verification:

- Baseline numbers of the new lines are written into the `## Review` notes of this plan.

**Implementation Note**: After this phase, pause for the human to confirm the baseline before Phase 2.

---

## Phase 2: Background loop on a hot set

### Overview

The 1 s loop syncs only sessions that can change: the live or busy ones and the ones not built yet. A cold pass
every 30 s keeps today's full behaviour: a fresh list, a sync of every session, and the sweep.

### Changes Required:

#### 1. Build loop scheduling

**File**: `scripts/wal-server.ts`

**Intent**: Split `build` (`:466-495`) into a hot tick (every `TICK_MS`) and a cold pass (every ~30 s). The hot tick
syncs, in the same 50 ms slices, the ids that are live or busy in the newest list, plus every id for which
`observer.built()` is false. The cold pass is today's loop: `discovery.list()`, sync of every id, `seen`, then
`sweep` with the full id set.

**Contract**: Invariants kept: `sweep` gets only the cold-pass id set; `seen` (`:458`, `:481`) still gets every id
at each cold pass; the lock rule (`dirOf` / `hold`, `:196-201`, `:476-479`) is unchanged. The hot-set choice is a
pure function (newest list, built predicate → ids) so it can be unit-tested.

#### 2. Newest list without rescan

**File**: `scripts/discovery.ts`

**Intent**: Let the hot tick read the newest result of `list()` that any caller produced (e.g. `/sessions` every
5 s from the page), so the tick needs no walk. Every other caller still calls `list()` and gets a fresh scan.

**Contract**: New read-only accessor of the last `list()` result (or null before the first). It runs none of the
side effects of `list()` (`misses.clear()` at `:375`, locate state); those stay inside `list()`.

#### 3. No open for an unchanged transcript

**File**: `scripts/observer.ts`

**Intent**: `lines()` (`:190-197`) opens and closes the file even when `from >= size`. Return `from` at once in
that case.

**Contract**: Same return value as today for `from >= size`; the ENOENT → null path is unchanged for real reads.

#### 4. Tests

**File**: `scripts/observer-server.test.ts` (and a unit test file for the hot-set function in the existing style)

**Intent**: Prove nothing that the per-second full sync guaranteed is lost: a new session, a new subagent file, a
WAL inode change and a trashed session each take effect by the next cold pass; a picked session still sees a
shrunk or replaced WAL / transcript within its 250 ms tick. Expose the cold-pass interval through an env var for
tests only, as `WAL_NO_BUILD` is (`wal-server.ts:497`).

**Contract**: Env var for the cold interval, tests only. Hot-set function covered for live, busy, not built, and
neither.

### Success Criteria:

#### Automated Verification:

- Tests pass: `npm test`
- Type check passes: `npm run check`
- Lint passes: `npm run lint`
- Bench (phase review only, after `free -m`): `npm run bench` — new budget `idle loop max` < 50 ms passes, all
  existing budgets pass

#### Manual Verification:

- On real data, after the startup replay, the idle event-loop delay max per 5 s stays < 50 ms (research method:
  profiler preload with `monitorEventLoopDelay`).
- A new Claude session started during the run appears in the sidebar and its stats build when picked.

**Implementation Note**: After this phase and all automated verification passes, pause for manual confirmation.

---

## Phase 3: Stats store skips unused lines

### Overview

The stats store reader parses only the record kinds the store uses; `ev` and `call` lines are skipped by a byte
check before `JSON.parse`.

### Changes Required:

#### 1. Kind filter in the target reader

**File**: `scripts/target.ts`

**Intent**: Let `createTargetReader` take an optional set of kinds. A line whose `{"k":"<kind>"` prefix is not in the
set is skipped without `JSON.parse`; the offset still moves past it, and the reset on shrink / new inode
(`:153-158`) is unchanged.

**Contract**: `createTargetReader(file, kinds?)`; without `kinds` the behaviour is exactly today's. A line whose
prefix cannot be read as `{"k":"…"` is parsed as today (unknown shapes keep today's handling).

#### 2. Store uses the filter

**File**: `scripts/sessions.ts`

**Intent**: Pass `STAT_KINDS` (`:15`) to the reader in `load` (`:47`). `version` keeps meaning "offset of the last
stats record read" (`:57`).

**Contract**: No API change; `SessionView` and `UsageTotals` are byte-identical to today for the same target.

#### 3. Tests

**File**: `scripts/target.test.ts`, `scripts/session-view.test.ts`

**Intent**: Reader with a kind set returns only those kinds with today's offsets, keeps a torn tail, and resets on
shrink / new inode. The store view per scope equals the frozen view (`session-view.test.ts:447-456`) with the
filter on.

**Contract**: New cases in the existing `node:test` style.

### Success Criteria:

#### Automated Verification:

- Tests pass: `npm test`
- Type check passes: `npm run check`
- Lint passes: `npm run lint`
- Bench (phase review only, after `free -m`): `npm run bench` — `/session` cold and `/usage cold N` improve on the
  Phase 1 baseline; RSS budget passes

#### Manual Verification:

- On real data, a cold `/session` of the 35 MB target and a cold `/usage` of the 8 largest targets are clearly
  faster than the research baseline (1.58 s and 3.87 s), with the same response bodies.

**Implementation Note**: After this phase and all automated verification passes, pause for manual confirmation.

---

## Phase 4: `q` search in file order

### Overview

The `q` step reads each target once, forward, in file-offset order. Results, counts and order stay exactly as
today.

### Changes Required:

#### 1. File-order `q` pre-pass

**File**: `scripts/wal-index.ts`

**Intent**: When `q` is set, before the merge in `query` (`:724-793`) and in `byKey` (`:659-722`), compute per index
the rows that pass every other filter, sort them by offset, read them in one forward pass and keep the set of rows
whose text contains `q`. The matcher then checks set membership instead of calling `text()` per row. The set lives
for this request only.

**Contract**: Same rows, `total`, `counts`, `spans` and cursors as today for every filter and sort. The stream tick
(`walTick`) keeps today's per-row match for new rows.

#### 2. Byte matching for ASCII `q`

**File**: `scripts/wal-index.ts`

**Intent**: For an ASCII-only `q`, match on the raw bytes of the `sourceOf` suffix with ASCII case folding, without
building a string per row. A non-ASCII `q`, or a line that contains `E2 84 AA` (Kelvin sign) or `C4 B0` (dotted
capital I), takes today's `toString().toLowerCase().includes()` path.

**Contract**: Result equal to `text(r).toLowerCase().includes(q)` for every row.

#### 3. Tests

**File**: `scripts/query.test.ts`

**Intent**: The new path returns the same rows as the old matcher for: ASCII and non-ASCII `q`, a Kelvin sign and a
dotted I in the text, `q` with cursor, `q` with each sort, and a target whose file order differs from time order.

**Contract**: New checks in the existing script style (`check(label, ok)`).

### Success Criteria:

#### Automated Verification:

- Tests pass: `npm test`
- Type check passes: `npm run check`
- Lint passes: `npm run lint`
- Bench (phase review only, after `free -m`): `npm run bench` — `q common 5 sessions` ≤ 500 ms, rare `q` within its
  existing budget, RSS budget passes

#### Manual Verification:

- On real data, `q=error` over the 5 largest targets returns the same rows as before, clearly faster than the
  research baseline (1.3-4.0 s).

**Implementation Note**: After this phase and all automated verification passes, pause for manual confirmation.

---

## Phase 5: Real-data proof and yield gate

### Overview

Repeat the research measurements on real data, record before/after, and decide on the deferred yielding work.

### Changes Required:

#### 1. Review notes

**File**: `.ai/changes/session-explore-speed/plan.md`

**Intent**: Add a `## Review` section with the before/after table (same rows as the research baseline table and the
event-loop delay table) and peak RSS after 8 stats + 5 Events picks.

**Contract**: The section exists and lists each research baseline row with its new value.

### Success Criteria:

#### Automated Verification:

- Full suite passes: `npm test && npm run check && npm run lint`

#### Manual Verification:

- Before/after table written; peak RSS on the same picks ≤ the research value (~780 MB).
- Yield gate: if a single pick or filter still blocks the event loop > ~500 ms, a follow-up change for yielding in
  long requests is opened (named in the Review section); otherwise the item is closed as not needed.
- The operator confirms in the browser that picking sessions and changing Events filters feel instant.

---

## Testing Strategy

### Unit Tests:

- Hot-set function: live, busy, not built, neither; empty list before the first `list()`.
- Target reader kind filter: offsets, torn tail, reset on shrink and new inode.
- `q` pre-pass: equality with the old matcher, Kelvin sign, dotted I, non-ASCII `q`, cursor, sort, file order ≠
  time order.

### Integration Tests:

- `observer-server.test.ts`: new session, new subagent, WAL inode change and trash each take effect by the next
  cold pass (short interval through the test env var); picked session sees a shrink within its tick.
- `session-view.test.ts`: store view with the filter equals the frozen view per scope.

### Manual Testing Steps:

1. Start the server with the research profiler preload on real data; wait for the replay to end.
2. Record idle event-loop delay for 40 s.
3. Run the research request burst (pick, `/usage` 8, `/events` 5, `q=error`, `q=warn`, `/sessions`); record times.
4. Compare with the research tables; check RSS.
5. Open the page; pick sessions and change Events filters; confirm it feels instant.

## Performance Considerations

- Peak RSS must not exceed today on the same picks; the plan adds only per-request hit sets and an id set.
- Benches are heavy: run them only in phase reviews, one at a time, after `free -m` shows ≥ 1.5 GiB.

## Migration Notes

None: no on-disk format changes; targets stay as they are.

## References

- Related research: `.ai/changes/session-explore-speed/research.md`
- Prior decision on sort scans: `.ai/changes/wal-sort-capabilities/plan.md:63`, `:315-317`
- Bench rule: `.ai/changes/wal-sort-capabilities/tickets/T7.md:23`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See the progress-format reference of `mario:kit`.

### Phase 1: Bench baseline

#### Automated

- [x] 1.1 Type check passes: `npm run check` — 730509d · verified
- [x] 1.2 Lint passes: `npm run lint` — 730509d · verified
- [x] 1.3 Benches run and print the new lines: `npm run bench` — 730509d · verified

#### Manual

- [ ] 1.4 Baseline numbers of the new lines are written into the Review notes

### Phase 2: Background loop on a hot set

#### Automated

- [x] 2.1 Tests pass: `npm test` — ed1131a · verified
- [x] 2.2 Type check passes: `npm run check` — ed1131a · verified
- [x] 2.3 Lint passes: `npm run lint` — ed1131a · verified
- [x] 2.4 Bench: idle loop max < 50 ms and existing budgets pass — ed1131a · verified

#### Manual

- [ ] 2.5 Real data: idle event-loop delay max per 5 s < 50 ms after the replay
- [ ] 2.6 A new Claude session appears in the sidebar and builds when picked

### Phase 3: Stats store skips unused lines

#### Automated

- [x] 3.1 Tests pass: `npm test` — ff5ffd7 · verified
- [x] 3.2 Type check passes: `npm run check` — ff5ffd7 · verified
- [x] 3.3 Lint passes: `npm run lint` — ff5ffd7 · verified
- [x] 3.4 Bench: cold `/session` and cold `/usage` improve on baseline; RSS budget passes — ff5ffd7 · verified

#### Manual

- [ ] 3.5 Real data: cold `/session` and cold `/usage` 8 faster than research baseline, same bodies

### Phase 4: `q` search in file order

#### Automated

- [x] 4.1 Tests pass: `npm test` — ade19ca · verified
- [x] 4.2 Type check passes: `npm run check` — ade19ca · verified
- [x] 4.3 Lint passes: `npm run lint` — ade19ca · verified
- [x] 4.4 Bench: `q common 5 sessions` ≤ 500 ms; rare `q` and RSS budgets pass — ade19ca · verified

#### Manual

- [ ] 4.5 Real data: `q=error` over 5 largest targets returns the same rows, faster than baseline

### Phase 5: Real-data proof and yield gate

#### Automated

- [x] 5.1 Full suite passes: `npm test && npm run check && npm run lint`

#### Manual

- [ ] 5.2 Before/after table written; peak RSS ≤ research value
- [ ] 5.3 Yield gate decided: follow-up opened or closed as not needed
- [ ] 5.4 Operator confirms picks and Events filters feel instant in the browser

## Review

Written by ticket T11 on 2026-12-10. Real data: `~/.claude/projects`, 457 sessions, 454 to 457 targets in `~/.claude/wal-viewer`.

### Method and limits

- A/B on the same real data, one server at a time. Base is `refs/remotes/origin/main` (65a3a02), change is HEAD (ade19ca). Each tree came from `git archive` into `/tmp`, and neither ran from the repo working tree. The trees are removed now.
- Four runs: base plain, change plain, base with the research profiler preload, change with it. Port 7799, started after the replay, first request after `/observer` showed no building session. Request times are curl `time_total`. CPU is the `utime+stime` delta of the server in `/proc/<pid>/stat` (10 ms ticks). Block is the largest latency of a probe (a `GET /nope` every 20 ms on its own connection) during the request.
- The host was loaded by other sessions. `/proc/pressure/cpu` some avg10/avg60 was 83-98 % in both plain runs, 69-96 % in the base profiled run and 17-60 % in the change profiled run. Wall times and block times include time the server process did not get a CPU. They only compare inside one run. Server CPU per request compares across runs, so the tables use it as the main number.
- The data moved between runs. The largest targets belong to live sessions: the targets in `~/.claude/wal-viewer` grew from 523 MB to 703 MB while the four runs went on. B1-B8 are the eight largest targets at the start of each run, and the set differs between runs (55, 48, 40, 32, 31, 30, 29, 29 MB at run 1, against 18-35 MB in the research). So the research values are history only, and base against change is the comparison.
- Equal bodies cannot be judged on that moving data. The check ran on a frozen copy of 8 large targets and their transcripts (`HOME=/tmp/eqhome`, 8 sessions, removed afterwards), base then change. Nine requests gave identical bodies without `gen`, `version`, `pipe` and `gens`: `/session` of B1, `/usage` of 8, and `/events` of 5 with `q=error` (12725 rows total), `q=warn` (4045), `q=zzqqxx` (0), `sort=tot`, `q=error&sort=tot`, `cat=tool`, `min_tok=2000`. The `head` field was also equal.

### Request table (plain server, warm page cache)

Each cell is `wall s / server CPU ms`. Research is the value of `research.md`, on older and smaller data.

| Action | Research | Base (origin/main) | Change (HEAD) |
| --- | --- | --- | --- |
| Startup: observer replays the targets | 2 min 33 s | 179 s | 197 s (profiled runs: 849 s base, 168 s change; load) |
| `/sessions` cold | 4.99 s | 0.64 / 30 | 0.06 / 20 |
| `/sessions` warm (3 runs) | 0.27-0.42 s | 2.34 / 60, 1.80 / 60, 1.01 / 20 | 0.01 / 20, 0.11 / 20, 0.04 / 20 |
| `/session?id=B1` cold | 1.58 s | 12.10 / 440 | 0.30 / 200 |
| `/session?id=B1` warm | 0.02-0.29 s | 6.00 / 200 | 0.01 / 20 |
| `/session?id=B2` cold | 1.41 s | 7.32 / 350 | 0.25 / 100 |
| `/session?id=B2` warm | 0.35 s | 4.52 / 250 | 0.06 / 10 |
| `/usage` 3 sessions (1 cold) cold | 1.07 s | 7.81 / 580 | 0.22 / 110 |
| `/usage` 3 sessions warm | 0.30 s | 0.59 / 100 | 0.14 / 50 |
| `/usage` 8 sessions (5 cold) cold | 3.87 s | 24.79 / 1350 | 1.73 / 350 |
| `/usage` 8 sessions warm | 0.60 s | 5.47 / 210 | 0.47 / 120 |
| `/events` B1 first page cold | 1.69 s | 16.65 / 600 | 4.77 / 910 |
| `/events` B1 first page warm | 0.19 s | 3.37 / 120 | 2.24 / 290 |
| `/events` B1 `cat=tool` | 0.04 s | 1.28 / 90 | 0.57 / 50 |
| `/events` B1 `sort=tot` | 0.09 s | 0.89 / 20 | 0.28 / 30 |
| `/events` B1 `min_tok=2000` | 0.01 s | 0.29 / 60 | 0.36 / 30 |
| `/events` B1 `q=error` | 1.66 s | 27.78 / 1640 | 5.25 / 490 |
| `/events` 5 first page cold | 7.26 s | 21.40 / 1700 | 35.75 / 2220 |
| `/events` 5 first page warm | 0.22 s | 11.74 / 270 | 5.38 / 190 |
| `/events` 5 `q=error` (3 runs) | 2.85 / 4.03 / 1.28 s | 160.08 / 6580, 37.97 / 6230, 26.41 / 5680 | 10.07 / 1010, 11.28 / 1120, 14.63 / 1040 |
| `/events` 5 `q=zzqqxx` | 1.52 s | 38.99 / 5740 | 13.40 / 970 |
| `/events` 5 `sort=tot` | 0.23 s | 0.81 / 70 | 2.31 / 260 |
| `/events` empty pick cold | 8.29 s | 41.15 / 4760 | 109.60 / 5070 |
| `/events` empty pick warm | not measured | 3.40 / 950 | 25.92 / 1210 |
| Cheap `/events` B1, 15 runs | 3-18 ms, spikes 92 / 217 / 240 ms | median 7 ms, max 651 ms; CPU 0-100 ms | median 150 ms, max 660 ms; CPU 0-70 ms |

Reading the table:

- The pick path and the `q` path improved on the same data. Server CPU: `/session` B1 cold 440 to 200 ms, B2 cold 350 to 100 ms, `/usage` 8 cold 1350 to 350 ms, warm `/session` 200 to 20 ms. `q=error` over 5 sessions: 5680-6580 ms to 1010-1120 ms (about 6 times less). `q=zzqqxx`: 5740 to 970 ms. Phase 3 and Phase 4 hold.
- The Events paths that no phase touched did not regress. My single samples (B1 first page cold 600 to 910 ms, 5-session first page cold 1700 to 2220 ms, `sort=tot` over 5 sessions 70 to 260 ms) were taken at 97 % pressure and on moving data, so they are noise. The T12 review measured server CPU base against change on copied targets and found no regression: B1 index build 765-1162 ms against 910-1119 ms, 5-target index build 2633-3074 ms against 2733-3331 ms, `sort=tot` 35-96 ms against 33-94 ms. B1 was a different session in each run. My profiled run agrees for the 5-session first page: 3550 ms base, 3440 ms change.
- Wall times of the cheap `/events` rows (change median 150 ms against base 7 ms) come from the host load at that moment: their CPU is 0-70 ms in both trees, so the server work is the same.

### Event-loop delay table (research profiler preload)

`monitorEventLoopDelay`, resolution 10 ms, 500 µs sampling profiler on. A window is 5 s. The mean delay cannot go under the 10 ms resolution.

| Phase | Research | Base (origin/main) | Change (HEAD) |
| --- | --- | --- | --- |
| Startup replay, max per 5 s | 0.7-1.1 s, once 9.1 s | 0.3-3.6 s, first window 26.9 s | 0.04-1.0 s, first window 14.8 s |
| Idle after the replay, 40 s: max per 5 s (p99) | 270-610 ms (160-390) | 373-1129 ms (206-607), mean 51-80 ms | 32-87 ms (14-39), mean 10.2-10.7 ms |
| Pick / filter burst, max per 5 s | 4.6-27.6 s | 6.7, 13.8, 60.6, 61.7, 121.3, 27.4 s | 1.2, 6.4, 3.0 s |

The idle probe of the plain run gives the same order (largest probe latency per 5 s window over 8 windows): base 813-2001 ms, change 89-379 ms. The idle server CPU share is not comparable: 2.2 % base and 2.1 % change in the plain runs, 2.8 % and 5.9 % in the profiled runs. A starved process cannot use more CPU, and the profiled change run had the lightest host load (17-60 %).

Plan row 2.5 (`idle max per 5 s < 50 ms`): 5 of the 8 idle windows of the profiled change run are under 50 ms; the maximum is 87 ms (with the profiler on and a loaded host). The mean delay of 10.2-10.7 ms is the floor of the timer. The bar is close but not met in every window, so the row stays unticked for the operator.

### Burst (research burst order: pick, `/usage` 8, `/events` 5, `q=error`, `q=warn`, `/sessions`), profiled runs

Each cell is `wall s / server CPU ms`.

| Request | Base | Change |
| --- | --- | --- |
| `/session` B1 (cold) | 18.71 / 1130 | 0.33 / 210 |
| `/usage` 8 (cold) | 67.59 / 3200 | 1.24 / 600 |
| `/events` 5 first page | 66.28 / 3550 | 6.39 / 3440 |
| `/events` 5 `q=error` | 121.22 / 11880 | 3.00 / 1340 |
| `/events` 5 `q=warn` | 28.92 / 10610 | 2.47 / 1260 |
| `/sessions` | 1.29 / 250 | 0.19 / 90 |

The CPU profiles of the burst were taken with the research preload and are not kept (they were written to `/tmp/walprof-after/`, outside the repo). Their key numbers: busy 306.6 s in the base run against 14.5 s in the change run. The base run is dominated by `read` (133.6 s self), as in the research; the change run has `parse` 2.5 s, GC 2.2 s and the two `q` regexes 1.1 s each.

### Peak RSS after 8 stats picks and 5 Events picks

`VmHWM` in `/proc/<pid>/status`, plain server, read after `/usage` 8 and the five-session `/events` requests, before the empty pick.

| | Research | Base | Change |
| --- | --- | --- | --- |
| Peak RSS | 732-784 MB | 837 MB | 703 MB |
| After the empty pick too | not measured | 837 MB | 934 MB |
| Profiled burst, end of run | not measured | 1049 MB | 1007 MB |

Plan row 5.2 (peak RSS at most the research value, 780 MB): 703 MB passes. The base tree on today's larger data reaches 837 MB. The empty pick, which the research did not count in its peak, takes the change tree to 934 MB. The profiled runs carry the profiler buffers.

### Bench lines of the phase reviews (plan row 1.4 baseline)

Source: the Results of T3, T6, T8 and T10. Host CPU pressure was 63-97 % for all of them, so wall budgets are noisy.

| Line | T3 baseline | T6 (change, Phase 2) | T8 (Phase 3) | T10 (Phase 4) |
| --- | --- | --- | --- | --- |
| bench-sessions: idle loop p99/max | 58/58 ms | 38/38 and 18/18 ms (A 38/38, 17/17) | 41/41 ms | not run |
| bench-sessions: `/usage` cold 8 | 8 ms | 8 ms, 8 ms | 94 ms (CPU 51 ms in the store against 115 ms parsing every line) | not run |
| bench-sessions: `/sessions` cold | 492 ms | 230, 231 ms | 1801 ms (load) | not run |
| bench-sessions: loop under pick p99/max | 96/96 ms | 54/54, 74/74 ms | 308/308 ms (load) | not run |
| bench-sessions: `/session` cold | 98 ms | 95, 108 ms | 395 ms (HEAD pairs 394 to 149, 523 to 285, 1082 to 197, 666 to 298 ms) | not run |
| bench-sessions: `/session` cached | 65 ms | 49, 66 ms | 121 ms | not run |
| bench-sessions: tick, 1 MB append | 49 ms (372 new requests) | 73, 121 ms | 406 ms | not run |
| bench: idle loop p99/max | 177/177 ms | 62/62 ms (A 121/121) | not run | not run |
| bench: loop under cold events p99/max | 5232/5232 ms | 3308/3308 ms (A 3431/3431) | not run | not run |
| bench: first page | 281 ms | 194 ms | not run | not run |
| bench: `q` (rare) query | 1657 ms | 1162 ms | not run | 700 ms CPU on HEAD, 460-530 ms on the change (wall 1440-4032 ms) |
| bench: `q` common 5 sessions | 2014 ms | 1458 ms | not run | CPU pass 284 and 343 ms against 643 and 645 ms of the per-row matcher (ratio at most 0.8) |
| bench: `sort=tot q` next page | 565 ms | 518 ms (A 489 ms) | not run | change 336 ms wall / 120 ms CPU against HEAD 1316 ms / 200 ms |
| bench: server RSS | 514 MB | 461 MB | not run | 470 and 430 MB (HEAD 430 and 287 MB) |

### Yield gate

The gate: a single pick or filter that still blocks the event loop for more than about 500 ms opens a follow-up change for yielding in long requests.

Measured worst blocks. A request handler is synchronous, so the server CPU of one request is the shortest block it can cause. The wall and probe values are higher because of host starvation. For the change tree:

| Request | Server CPU = block, at least | Largest loop-delay window in the profiled run |
| --- | --- | --- |
| `/events` empty pick (every session with a WAL), cold | 5070 ms | not run in the profiled run |
| `/events` 5 largest, first page, cold (builds 5 indexes) | 2220-3440 ms | 6392 ms |
| `/events` 5 largest, `q=error` or `q=warn` | 970-1340 ms | 3009 ms |
| `/events` B1, `q=error` | 490 ms | not run |
| `/events` B1 first page, cold | 910 ms | not run |
| `/usage` 8, cold | 350-600 ms | 1240 ms |
| `/session` B1, cold | 200-210 ms | 309 ms (probe) |

Outcome: the gate trips. At least three requests of the change tree block the loop for far more than 500 ms: the cold Events index build over several large sessions, the empty Events pick and a `q` filter over 5 large sessions. The picks of the Sessions page (`/session` cold, `/usage`) are at or under about 600 ms. A follow-up change for yielding in long requests is opened: **`session-explore-yield`**. Its scope, from this data: the Events index build (`createWalIndex` and `tail` parse of the cold targets), the file-order `q` pass over several sessions, and the empty pick over every session. It is not started here: no new change folder was made.

### Rows left to the operator or the next ticket

- 1.4: the bench lines above are the baseline.
- 2.5: the evidence is above (max 87 ms, 5 of 8 windows under 50 ms). 2.6: not run (it needs a new Claude session in a live browser).
- 3.5 and 4.5: the evidence is above. Same bodies on the frozen copy, `/session` and `/usage` faster, `q=error` over 5 sessions about 6 times less CPU.
- 5.1: checked by the Phase 5 review ticket. 5.2 and 5.3: evidence above. 5.4: the browser check is the operator's.
