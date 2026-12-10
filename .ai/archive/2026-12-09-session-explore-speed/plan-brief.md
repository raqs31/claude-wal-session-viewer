# Session explore speed — Plan Brief

> Full plan: `.ai/changes/session-explore-speed/plan.md`
> Research: `.ai/changes/session-explore-speed/research.md`

## What & Why

Picking sessions and changing Events filters lag on real data (803 sessions, targets up to 35 MB). The server
stalls 270-610 ms every 5 s even when idle, `q` search takes 1.3-4 s, and a cold pick takes 1.4-7 s. The goal is
that these interactions feel instant.

## Starting Point

A 1 s background loop rescans the session list and syncs all 803 sessions every second. `q` reads each candidate
row from disk in time order, which jumps around the file. The stats store JSON-parses every target line and then
drops most of them.

## Desired End State

An idle server does almost nothing between 30 s cold passes, so requests never wait behind background work. `q`
reads each target once, forward. A cold pick parses only the stats lines. Same results, RSS no higher than today.

## Key Decisions Made

Decisions marked `[auto]` were settled by Opus consults (performance architect, risk skeptic, tie-breaker), as the
operator asked ("use subagents to discuss and settle the plan").

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Scope | Idle loop, `q` search, cold parse of the stats store | They are the measured causes of the felt lag; both consults agreed | Plan [auto] |
| Change detection | Hot set (live/busy + not built) every 1 s, full cold pass every 30 s | Picked sessions already sync every 250 ms; fs.watch risks inotify limits and still needs a sweep | Plan [auto] |
| Memory | Peak RSS no higher than today | Shared host with earlyoom; the plan adds only per-request sets | Plan [auto] |
| Proof | Bench cases + loop-delay probe + unit tests + real-data before/after | Repeatable numbers guard against regressions | Plan [auto] |
| `q` approach | File-order pre-pass per index; ASCII byte match with exact string fallback; no text or extension cache | Real targets showed 9-12 GB of window refills from in-file order jumps; caches cost RAM | Plan [auto] tie-break |
| Startup replay | Deferred | Skipping `absorb` loses writer state; picks during replay cost ~150 ms | Plan [auto] tie-break |
| Yield in long requests | Deferred behind a gate (> ~500 ms block after the fixes) | Needs async query and index pinning; new concurrency | Plan [auto] tie-break |
| Client row keys | Cut | Render cost unmeasured; dropping `qid` changes remount behaviour | Plan [auto] tie-break |
| Session list | `/sessions` stays fresh per request; only the hot tick reuses the newest result | Keeps live/busy flags and new sessions correct | Plan [auto] tie-break |
| Cost summary above the session | Deferred | A new format with drift risk; the cold-parse fix already cuts cold `/usage` | Plan [auto] |

## Scope

**In scope:**

- Bench cases for loop delay, common-word `q`, cold `/usage`
- Hot-set build loop with 30 s cold pass; no open of unchanged transcripts
- Kind filter in the target reader for the stats store
- File-order `q` pre-pass with ASCII byte matching
- Real-data before/after proof

**Out of scope:**

- Per-session cost/token summary, startup replay, yielding / worker thread, client table changes, shared readers,
  text caches, sort index, caching `/sessions`

## Architecture / Approach

The server keeps its single event loop and single-writer observer. Background work shrinks to the sessions that
can change. Two read paths get cheaper without new state: the stats reader skips lines by a prefix check, and the
`q` step reads each target sequentially into a per-request hit set.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Bench baseline | New bench lines and today's numbers | Synthetic data must have out-of-order rows to show the `q` effect |
| 2. Background loop on a hot set | Idle loop delay < 50 ms | Losing a guarantee of the full sync (sweep input, new sessions, subagents) |
| 3. Stats store skips unused lines | Faster cold `/session` and `/usage` | Offsets / version drift in the reader |
| 4. `q` search in file order | `q` on 5 big sessions ≤ 500 ms | Result drift for non-ASCII folding, cursors, sorts |
| 5. Real-data proof and yield gate | Before/after table, gate decision | Remaining multi-second cold `/events` block |

**Prerequisites:** ≥ 1.5 GiB free before each bench run; benches only in phase reviews.
**Estimated effort:** ~2-3 sessions across 5 phases.

## Open Risks & Assumptions

- A cold 5-session `/events` index build (7.3 s) still blocks the loop; only the Phase 5 gate addresses it.
- A new unpicked session or a subagent of an idle session builds up to 30 s later (seen at once when picked).
- The real-data numbers depend on page cache; before/after must use the same method.

## Success Criteria (Summary)

- Idle event-loop delay < 50 ms on real data; no random 200+ ms waits on cheap requests.
- `q` and cold picks several times faster, with identical results.
- The operator confirms that picks and Events filters feel instant.
