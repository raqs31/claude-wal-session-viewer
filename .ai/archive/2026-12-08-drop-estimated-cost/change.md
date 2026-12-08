---
change_id: drop-estimated-cost
title: Drop the estimated cost
status: archived
created: 2026-12-08
updated: 2026-12-08
archived_at: 2026-12-08T18:20:54Z
kind: light
---

## Notes

because we track the claude cost api we dont need the separated estimated-cost so our goal is to drop that part completely and old wal logs ignoring the estimation if exists, furthermore if there is any other estimations which covers native claude message payload we could also drop it as well
