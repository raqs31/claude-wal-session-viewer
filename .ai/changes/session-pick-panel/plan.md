# Session pick panel Implementation Plan

## Overview

A picked session that the sidebar filters hide stays picked today, so the views keep showing it. Only the date filters
unpick. This change makes every sidebar filter unpick the sessions it hides. It also adds a small panel under the
filters that lists the picked or shown sessions.

## What We're NOT Doing

- No server change.
- No change to the Events or Sessions tab layout. The Sessions tab keeps its empty-pick state.
- No "auto" tag for the newest-session fallback.
- No click action on a panel line other than its ×.
- No component test harness.

## Decisions

- Commit per ticket, on branch `feat/session-pick-panel` from `origin/main` (opus judge, delegated by the operator).
- The App effect unpicks each picked id that `list.sessions` holds and the sidebar filters hide. A pure helper
  `filteredOut` computes the ids. It replaces the date-only test.
- A search keystroke that hides a picked session unpicks it for good, in all tabs. This cost is accepted.
- `unpick` saves `unpicked(wantedRef.current, shownRef.current ?? [], ids)`, so stored ids that this tab does not list
  survive.
- The panel is inline in `Sidebar.tsx`, inside `.sb-top`, directly after `.sb-f`. The filter fold does not hide it.
- A panel line holds the live dot, `title || short(id)`, a muted `short(id)` and an × that calls `toggle(id)`. Its
  tooltip holds the project cwd or slug and the full id. The panel is hidden when `pickedRows` is empty. Its height is
  capped at about 5 lines, with its own scroll.
- Known gap, accepted: with a stored id that this tab does not list, a filtered-out newest-session fallback stays shown.
- Known gap, accepted: a standing filter in one tab unpicks, through storage sync, a session that another tab just
  picked when the filter hides it. Date filters did this before this change.

## Phase 1: Filters drop hidden picks, picked panel

### Changes Required:

#### 1. Pure pick helpers and their tests

**File**: `web/src/lib/pick.ts`, `web/src/lib/pick.test.ts`

**Intent**: Add the two pure helpers that the hook and App use, with unit tests S1-S3.

**Contract**: `export const filteredOut = (pick: readonly string[], sessions: readonly SessionMeta[], listed: readonly SessionMeta[]): string[]`
returns the ids of `pick`, in pick order, that `sessions` holds and `listed` does not.
`export const unpicked = (wanted: readonly string[] | null, shown: readonly string[], ids: readonly string[]): string[]`
returns `(wanted ?? shown)` without `ids`.

#### 2. Wire the helpers into usePick and App

**File**: `web/src/usePick.ts`, `web/src/App.tsx`

**Intent**: Every sidebar filter unpicks the sessions it hides, and `unpick` keeps the stored ids that this tab does
not list.

**Contract**: `unpick` (`web/src/usePick.ts:79`) saves `unpicked(wantedRef.current, shownRef.current ?? [], ids)`. The
effect at `web/src/App.tsx:58-62` calls `unpick(filteredOut(pick, list.sessions, listed))` when the result is not
empty. `inDates` leaves the App import if nothing else uses it.

#### 3. Picked-sessions panel in the sidebar

**File**: `web/src/components/Sidebar.tsx`, `web/src/styles.css`

**Intent**: Show the picked or shown sessions in a small panel under the sidebar filters.

**Contract**: a `.sb-p` block inside `.sb-top`, directly after `.sb-f`, rendered only when `pickedRows`
(`web/src/components/Sidebar.tsx:116`) is not empty. One line for each row, with the content of the Decisions.

#### 4. Correct the why of the panel height cap

**File**: `web/src/styles.css`

**Intent**: The comment above `.sb-p` claims that `.sb-top` does not scroll, which is false. Give the true reason.

**Contract**: one comment line above `.sb-p`; no CSS rule changes.

### Success Criteria:

#### Automated Verification:

- S1 (RED first): it returns [B], and not Z, which this tab does not list — `node --test web/src/lib/pick.test.ts`
- S2 (RED first): it returns [Y], so a stored id that this tab does not list survives the unpick — `node --test web/src/lib/pick.test.ts`
- S3 (RED first): it returns [], so a hidden newest-session fallback becomes "all listed" — `node --test web/src/lib/pick.test.ts`
- The pick helpers pass their unit tests: `node --test web/src/lib/pick.test.ts`
- usePick and App typecheck and lint: `npx tsc -p web/tsconfig.json && npx biome ci web/src/usePick.ts web/src/App.tsx`
- The sidebar panel typechecks and lints: `npx tsc -p web/tsconfig.json && npx biome ci web/src/components/Sidebar.tsx web/src/styles.css`
- The panel CSS comment states the true reason: `npx biome ci web/src/styles.css`
- The required checks of the project pass: `npm run lint && npm run check && npm test`

#### Manual Verification:

- Pick a session, set a filter that hides it, pick another: only the new session stays picked.
- The panel under the filters lists the picked or shown sessions, its × unpicks one, and it is hidden when the view shows all listed sessions.

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See the progress-format reference of `mario:kit`.

### Phase 1: Filters drop hidden picks, picked panel

#### Automated

- [x] 1.1 The pick helpers pass their unit tests — 9f1f05f · verified
- [x] 1.2 usePick and App typecheck and lint — 21135c5 · verified
- [x] 1.3 The sidebar panel typechecks and lints — 4596394 · verified
- [x] 1.4 S1 (RED first): it returns [B], and not Z, which this tab does not list — 9f1f05f · verified
- [x] 1.5 S2 (RED first): it returns [Y], so a stored id that this tab does not list survives the unpick — 9f1f05f · verified
- [x] 1.6 S3 (RED first): it returns [], so a hidden newest-session fallback becomes "all listed" — 9f1f05f · verified
- [x] 1.10 The panel CSS comment states the true reason — 687e208 · verified
- [x] 1.7 The required checks of the project pass — 687e208 · verified

#### Manual

- [ ] 1.8 Pick a session, set a filter that hides it, pick another: only the new session stays picked.
- [ ] 1.9 The panel under the filters lists the picked or shown sessions, its × unpicks one, and it is hidden when the view shows all listed sessions.
