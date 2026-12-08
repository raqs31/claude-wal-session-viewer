# Drop the Estimated Cost Implementation Plan

## Overview

The viewer shows two costs: an estimate from `scripts/pricing.json` and the cost that Claude Code records in its
`cost-state` entry. The recorded cost is the real figure, so this change removes the estimate from the server, the API,
the web UI, the tests and the README.

## What We're NOT Doing

- No change to the per-call token split (`tok` records, the Output/Result/Total/Total+In columns).
- No change to the recorded cost logic (`cost` target records, `recordedCostUsd`, `UsageTotals.recorded`).
- No change to the wal-hook plugin.
- No migration of old WAL or target files: the estimate was never stored, it was computed on read.

## Decisions

- Commit mode: one.
- Test plan: no.
- Keep the per-call token split.
- Drop the per-agent cost cells: the By agent `Est.` column and the agent `Cost (estimated)` tile.
- The recorded cost labels (`Rec.`, `Cost (recorded by Claude Code)`, `Recorded cost`) stay as they are.

## Phase 1: Remove the estimate

### Changes Required:

#### 1. Server and API

**File**: `scripts/transcripts.ts`, `scripts/session-view.ts`, `shared/api.ts`, `scripts/pricing.json` (deleted),
`package.json`, `scripts/transcripts.test.ts`, `scripts/usage.test.ts`, `scripts/session-view.test.ts`

**Intent**: Remove `Price`, `Pricing`, `costOf` and the `pricing` argument of `aggregate`. Remove `StatRow.cost`. Delete
`pricing.json`, its load and its copy in `build:dist`.

**Contract**: `aggregate(records, scope, turnStarts, compacts?)`. `StatRow` is `Usage & { requests: number }`.
`UsageTotals.totals` has no `cost`. `recordedCostUsd`, `recorded` and `missing` are unchanged.

#### 2. Web UI

**File**: `web/src/components/SessionStats.tsx`, `web/src/lib/agentStats.ts`, `web/src/lib/usage.ts`,
`web/src/lib/agentStats.test.ts`, `web/src/lib/usage.test.ts`, `web/src/lib/series.test.ts`

**Intent**: Remove each estimated cost cell, column and tile. Keep each recorded cost cell, column and tile.

**Contract**: No `Est.` column in `Head`/`Cells`. No `Cost (estimated)` tile in `Totals` or `agentDetail`. No
`estimated` tile in the usage tiles. `Rec.`, `Cost (recorded by Claude Code)` and `Recorded cost` stay.

#### 3. README

**File**: `README.md`

**Intent**: Remove the estimated cost bullet. Reword the recorded cost bullet so it does not compare with an estimate.

**Contract**: The cost bullets under the usage section near `README.md:243`. No mention of `pricing.json` or of an
estimate is left.

### Success Criteria:

#### Automated Verification:

- The server tests pass: `node --test scripts/transcripts.test.ts scripts/usage.test.ts scripts/session-view.test.ts scripts/sessions.test.ts`
- The whole code type-checks and the web tests pass: `npm run check && node --test web/src/lib/*.test.ts`
- The README has no estimate left: `! grep -niE "estimat|pricing" README.md`
- The required checks of the project pass: `npm run check && npm run lint && npm test`

#### Manual Verification:

- The Sessions stats and the usage tiles show the recorded cost and no estimated cost.

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See the progress-format reference of `mario:kit`.

### Phase 1: Remove the estimate

#### Automated

- [x] 1.1 The server tests pass — 0dd0e3a · verified
- [x] 1.2 The whole code type-checks and the web tests pass — 0dd0e3a · verified
- [x] 1.3 The README has no estimate left — 0dd0e3a · verified
- [x] 1.4 The required checks of the project pass — 0dd0e3a · verified

#### Manual

- [x] 1.5 The Sessions stats and the usage tiles show the recorded cost and no estimated cost — 0dd0e3a
