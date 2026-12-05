---
change_id: wal-hook-worktree-hooks
title: Stop wal-hook from replacing worktree creation and removal
status: implementing
created: 2026-12-06
updated: 2026-12-06
archived_at: null
kind: light
---

## Notes

BUG: `claude --worktree <name>` fails on every project while wal-hook@claude-wal-session-viewer (v1.0.1) is enabled: "Error creating worktree: WorktreeCreate hook failed: hook succeeded but returned no worktree path (command: echo the path to stdout; http/callback: return hookSpecificOutput.worktreePath)".

CAUSE: plugins/wal-hook/hooks/hooks.json registers wal-hook.mjs for WorktreeCreate like every other event. WorktreeCreate is not a notification: a hook on it REPLACES Claude Code's own git worktree creation and must print the created worktree path to stdout. wal-hook.mjs never writes stdout (rule 2 in its header), so Claude gets no path and aborts.

FIX: (1) Remove the WorktreeCreate entry from hooks.json. (2) Check the Claude Code hooks docs for WorktreeRemove; if a hook on it also replaces default behaviour, remove it too. (3) Record in the wal-hook.mjs header (or next to the hook list) that these events replace default behaviour, so a future "register every event" change does not bring the bug back. Fix any doc or test that lists the registered events. (4) Bump the wal-hook plugin version (plugin.json and marketplace entry, wherever the repo keeps it).

VERIFY: the repo's own tests/lint pass; in a scratch git repo under /tmp, `claude --worktree test-wal -p "pwd"` (or equivalent) creates the worktree with the plugin loaded from this checkout via --plugin-dir, then remove it with git worktree remove.

DELIVERY: commit with Conventional Commits on a new branch fix/wal-hook-worktree-hooks, push it to origin, open a PR with gh against main. Never merge the PR. Never push to main.
