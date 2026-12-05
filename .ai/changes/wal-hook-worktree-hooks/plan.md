# Stop wal-hook from replacing worktree creation and removal Implementation Plan

## Overview

The wal-hook plugin registers its logger for `WorktreeCreate` and `WorktreeRemove`. A hook on these events replaces
Claude Code's own git worktree creation and removal, so `claude --worktree` fails. This change unregisters both
events, records why in the hook header, guards it with a test, and bumps the plugin to 1.0.2.

## What We're NOT Doing

- No change to the logger code of `wal-hook.mjs`, only its header comment.
- No bump of `package.json` or `package-lock.json` (that starts an npm release of the viewer).
- No change to other registered events.

## Decisions

- [auto] Remove `WorktreeRemove` too: the docs say a hook on it replaces the default git removal.
- [auto] Add a jq check to `wal-hook.test.sh` that fails when `hooks.json` registers either event.
- [auto] Bump `plugins/wal-hook/.claude-plugin/plugin.json` to 1.0.2 only. `marketplace.json` has no version field.
- [auto] Fix the stale `settings.json` mention in the `wal-hook.mjs` header to `hooks.json`.
- [auto] One work ticket. Commit mode `one`, then push the branch and open a PR.

## Phase 1: Unregister worktree events

### Changes Required:

#### 1. wal-hook registration, header, test and version

**File**: `plugins/wal-hook/hooks/hooks.json`, `plugins/wal-hook/hooks/wal-hook.mjs`, `plugins/wal-hook/hooks/wal-hook.test.sh`, `plugins/wal-hook/.claude-plugin/plugin.json`

**Intent**: Drop the `WorktreeCreate` and `WorktreeRemove` keys from `hooks.json`. State in the header that these
events replace default behaviour and must never be registered. Add a test check that fails if they come back. Bump the
plugin version.

**Contract**: `hooks.json` keys = the current keys minus `WorktreeCreate` and `WorktreeRemove`. `plugin.json`
`version` = `1.0.2`. `wal-hook.test.sh` prints an `ok` line for the new check and still ends with `all checks passed`.

#### 2. wal-hook.mjs header wording and width (review follow-up)

**File**: `plugins/wal-hook/hooks/wal-hook.mjs`

**Intent**: Replace the stale "settings block" wording with `hooks.json`, and rewrap the header so no line is longer
than 105 characters.

**Contract**: Header comment only (lines 1-24). No code change.

### Success Criteria:

#### Automated Verification:

- hooks.json has neither event and the hook test passes: `jq -e '.hooks | has("WorktreeCreate") or has("WorktreeRemove") | not' plugins/wal-hook/hooks/hooks.json && bash plugins/wal-hook/hooks/wal-hook.test.sh`
- The header has no stale wording and no line over 105 characters: `! grep -n 'settings block' plugins/wal-hook/hooks/wal-hook.mjs && awk 'NR<=24 && length>105{exit 1}' plugins/wal-hook/hooks/wal-hook.mjs`
- The required checks of the project pass: `npm run lint && npm run check && npm test`

#### Manual Verification:

- In a scratch git repo under `/tmp`, `claude --plugin-dir <checkout>/plugins/wal-hook --worktree test-wal -p "pwd"` creates the worktree; `git worktree remove` removes it.
  Agent-verified by the orchestrator on 2026-12-06 (installed 1.0.1 reproduced the error; the checkout created the
  worktree and logged 8 WAL events). Operator confirmation is still open.

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Unregister worktree events

#### Automated

- [x] 1.1 hooks.json has neither event and the hook test passes — e45f2cb · verified
- [x] 1.4 The header has no stale wording and no line over 105 characters — e45f2cb · verified
- [x] 1.2 The required checks of the project pass — e45f2cb · verified

#### Manual

- [ ] 1.3 Scratch-repo claude --worktree creates the worktree with the plugin loaded
