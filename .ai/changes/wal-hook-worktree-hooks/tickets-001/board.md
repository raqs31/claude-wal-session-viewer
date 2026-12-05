# Board — Stop wal-hook from replacing worktree creation and removal

change: wal-hook-worktree-hooks · board: main · caps: soft 10000 · hard 20000 tokens · history: wal.md

## Goal

Unregister WorktreeCreate and WorktreeRemove from wal-hook, guard it in the header and the test, bump the plugin to 1.0.2.

## Facts

## Decisions

- 2026-12-06 orchestrator: mode: light
- 2026-12-06 orchestrator: commit: one
- 2026-12-06 orchestrator: [auto] Operator runs unattended; each interview question went to an opus consult.
- 2026-12-06 orchestrator: [auto] Commit mode one: one work commit plus the epilogue; then push the branch and open a PR (operator order).
- 2026-12-06 orchestrator: [auto] No test plan; one regression check in wal-hook.test.sh is enough.
- 2026-12-06 orchestrator: [auto] Remove WorktreeRemove too: the docs say a hook on it replaces the default git removal.
- 2026-12-06 orchestrator: [auto] Add a jq check to wal-hook.test.sh that fails when hooks.json registers WorktreeCreate or WorktreeRemove.
- 2026-12-06 orchestrator: [auto] Bump plugins/wal-hook/.claude-plugin/plugin.json to 1.0.2 only; package.json stays, because a bump there starts an npm release. marketplace.json has no version field.
- 2026-12-06 orchestrator: [auto] One work ticket for all edits.
- 2026-12-06 orchestrator: [auto] Fix the stale 'settings.json' in the wal-hook.mjs header to hooks.json.
- 2026-12-06 orchestrator: [auto] Orchestrator runs the scratch-repo claude --worktree check after the review.
- 2026-12-06 orchestrator: [auto] Plan and tickets approved: they follow the opus consult answers one to one.
- 2026-12-06 orchestrator: [auto] follow-ups: 2 taken (header 'settings block' wording, header line width), 1 left (usage.test.ts flake: not reproduced, not this change)
- 2026-12-06 orchestrator: [auto] Commit message approved unattended: fix(wal-hook-worktree-hooks): stop wal-hook from replacing worktree creation and removal
- 2026-12-06 orchestrator: [auto] Removed a stale empty .git/index.lock (mtime 2026-11-20, no git process running) that blocked the commit.
- 2026-12-06 orchestrator: [auto] No /mario:impl-review: the reviewer already approved the small diff (opus consult).
- 2026-12-06 orchestrator: [auto] No archive: archive comes after the PR is merged (opus consult).
- 2026-12-06 orchestrator: [auto] Row 1.3 stays open: agent-verified only; operator confirmation goes to the PR body (opus consult).

## Tickets

<!-- tickets:start — rendered by board.py refresh -->
| id | status | phase | holder | needs | tags | title |
| -- | ------ | ----- | ------ | ----- | ---- | ----- |
Closed: T1 done · T2 done · T3 done
<!-- tickets:end -->

## Log

- 2026-12-06 00:35 orchestrator: T1 done: both worktree events unregistered, header why, jq test check, plugin 1.0.2
- 2026-12-06 00:45 orchestrator: T2 done: Verdict approve; 2 minor follow-ups on the wal-hook.mjs header; usage.test.ts failure did not reproduce (2 clean runs)
- 2026-12-06 00:47 orchestrator: T3 done: header says hooks.json, rewrapped to <=100 chars
- 2026-12-06 00:47 orchestrator: Scratch repo: installed wal-hook 1.0.1 reproduced the WorktreeCreate error; checkout via --plugin-dir created the worktree, WAL logged 8 events, git worktree remove --force removed it (untracked command-audit.log from another hook)
- 2026-12-06 00:51 orchestrator: T2 done: Verdict approve after T3; all checks green (npm test 303/303)
- 2026-12-06 00:54 orchestrator: Commit e45f2cb (work + change folder); close-out
