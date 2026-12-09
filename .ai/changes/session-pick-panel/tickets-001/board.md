# Board — Session pick panel

change: session-pick-panel · board: main · caps: soft 10000 · hard 20000 tokens · history: wal.md

## Goal

Sidebar filters unpick the sessions they hide; a small panel under the filters lists the picked or shown sessions (web/src only).

## Facts

## Decisions

- 2026-12-09 orchestrator: mode: light
- 2026-12-09 orchestrator: operator: deliver unattended end to end on a branch; opus subagents discuss and judge the shape
- 2026-12-09 orchestrator: [auto] commit: per-ticket (opus judge: unattended run, one revert point per ticket); branch feat/session-pick-panel from origin/main
- 2026-12-09 orchestrator: [auto] mechanism: App effect unpicks every picked id that list.sessions holds and the sidebar filters (filterRows) hide, via pure helper filteredOut in lib/pick.ts; replaces the inDates-only test. Opus judge chose this over keeping the pick and intersecting in the views, because the old pick would come back when the filter is cleared.
- 2026-12-09 orchestrator: [auto] accepted cost: a search keystroke that hides a picked session unpicks it for good, in all tabs
- 2026-12-09 orchestrator: [auto] unpick fix: unpick saves unpicked(wantedRef.current, shownRef.current ?? [], ids) = (wanted ?? shown) minus ids, so stored ids this tab does not list survive
- 2026-12-09 orchestrator: [auto] panel: inline in Sidebar.tsx inside .sb-top right after .sb-f, not folded with filters; one line per pickedRows entry: live dot, title or short(id), muted short(id), x button calling toggle(id); tooltip project cwd/slug + full id; no auto tag, fallback shown like a pick; hidden when pickedRows is empty; max-height ~5 lines, overflow-y auto; line click does nothing
- 2026-12-09 orchestrator: [auto] SessionsTab empty-pick state stays as it is
- 2026-12-09 orchestrator: [auto] test plan: yes, unit scenarios S1-S3 in web/src/lib/pick.test.ts; gaps: App effect wiring, panel render, cross-tab storage sync
- 2026-12-09 orchestrator: [auto] known gap accepted: with a stored id this tab does not list, a filtered-out newest-session fallback stays shown (samePick stops the loop); not fixed in this change
- 2026-12-09 orchestrator: [auto] plan approved by opus consult after two edits (T2 loop note, T1 verify adds biome)
- 2026-12-09 orchestrator: follow-ups: 2 taken, 0 left (operator rule: fix every review follow-up without asking)
- 2026-12-09 orchestrator: [auto] known gap accepted: a standing filter in one tab unpicks, via storage sync, a session another tab just picked when the filter hides it (date filters did this before)
- 2026-12-09 orchestrator: [auto] end of run: skip /mario:impl-review and /mario:archive in this unattended run; the manual checks 1.8-1.9 wait for the operator

## Tickets

<!-- tickets:start — rendered by board.py refresh -->
| id | status | phase | holder | needs | tags | title |
| -- | ------ | ----- | ------ | ----- | ---- | ----- |
Closed: T1 done · T2 done · T3 done · T4 done · T5 done
<!-- tickets:end -->

## Log

- 2026-12-09 12:41 orchestrator: dispatched T1, T3 (sonnet, medium)
- 2026-12-09 12:42 orchestrator: T1 done: filteredOut, unpicked + S1-S3 in web/src/lib/pick.ts
- 2026-12-09 12:42 orchestrator: T3 done: .sb-p picked panel in Sidebar.tsx + styles.css
- 2026-12-09 12:42 orchestrator: T1 commit 9f1f05f
- 2026-12-09 12:42 orchestrator: T3 commit 4596394
- 2026-12-09 12:42 orchestrator: T2 done: App effect uses filteredOut, unpick saves unpicked(wanted, shown, ids)
- 2026-12-09 12:42 orchestrator: T2 commit 21135c5
- 2026-12-09 12:49 orchestrator: T4 approve (1st): 2 follow-ups taken -> T5 cut, known gap noted
- 2026-12-09 12:49 orchestrator: T5 done: .sb-p comment states the true why
- 2026-12-09 12:49 orchestrator: T5 commit 448ee65
- 2026-12-09 12:52 orchestrator: T4 approve (2nd): 1 minor follow-up on T5 comment, T5 reopened
- 2026-12-09 12:52 orchestrator: T5 done again: exact comment wording
- 2026-12-09 12:52 orchestrator: T5 commit 687e208
- 2026-12-09 12:55 orchestrator: T4 approve (3rd): no findings; close-out done
