---
change_id: session-pick-panel
state: complete
created: 2026-12-09
updated: 2026-12-09
alignment: null
---

# Test plan: Sidebar filters drop hidden picks, and a panel shows the picked sessions

## Critical paths

### CP-01: Session pick follows the sidebar filters

- Declared: filtering drop the previous picked session or by filter does not use them in the view
- Why: ive picked session then filter and pick another and the previus one is still selected
- Business case: the views show sessions that the operator can no longer see or pick in the sidebar
- Entry: the session sidebar filters and rows in the web UI
- Origin: new

## Test approach

Unit tests with `node --test` on the pure helpers in `web/src/lib/pick.ts`, in `web/src/lib/pick.test.ts`, with the
existing `row()` fixture. The project has no component test harness, so the React wiring is covered by
`npm run check` and `npm run lint`. The required checks are `npm run lint && npm run check && npm test`.

## Scenarios

### CP-01: Session pick follows the sidebar filters

#### S1 · unit · RED first

- Given: pick [A, B, Z], sessions [A, B, C] and listed [A]
- When: filteredOut runs
- Then: it returns [B], and not Z, which this tab does not list
- Check: `node --test web/src/lib/pick.test.ts`
- Protects: the views show sessions that the operator can no longer see or pick in the sidebar
- Why: filtering drop the previous picked session
- Case: critical
- Test: web/src/lib/pick.test.ts
- Flaky risk: none

#### S2 · unit · RED first

- Given: wanted [A, Y], shown [A] and ids [A]
- When: unpicked runs
- Then: it returns [Y], so a stored id that this tab does not list survives the unpick
- Check: `node --test web/src/lib/pick.test.ts`
- Protects: a filter in one tab must not erase picks that only other tabs list
- Why: the pick is shared across tabs and had storage bugs before (opus judge, delegated by the operator)
- Case: non-critical
- Test: web/src/lib/pick.test.ts
- Flaky risk: none

#### S3 · unit · RED first

- Given: wanted null, shown [N] and ids [N]
- When: unpicked runs
- Then: it returns [], so a hidden newest-session fallback becomes "all listed"
- Check: `node --test web/src/lib/pick.test.ts`
- Protects: a hidden fallback session stops being shown
- Why: filtering drop the previous picked session
- Case: critical
- Test: web/src/lib/pick.test.ts
- Flaky risk: none

## Not tested

- The App effect wiring — no component test harness; typecheck and lint cover it (opus judge)
- The picked-sessions panel render and its × — no component test harness; the operator checks it by eye
- Storage sync across browser tabs — no browser test harness in the project

## Current tests

- Scope: none
