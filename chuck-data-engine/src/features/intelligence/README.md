# INJ-INT-001 development checkpoint
This module is a **disabled-by-default** Bremer pilot. It currently contains a D1 schema and deterministic extraction functions with unit tests. It is not yet connected to live Slack or D1.
## Source rules
- Channel C0BMTE5G97D, official Circleback sender, Bremer-titled meetings only.
- Account reviews and introductions remain distinct meeting types.
- Extracted fragments are source-linked, redacted and unverified until reviewed.
- A backfill must read up to 30 days, fetch COMPLETE threads, and use a resumable cursor.
- Deleted/edited replies must invalidate derived facts after reprocessing.
## Release blockers
Wire the dedicated queue event hook before legacy bot relevance checks; add authenticated thread fetch, source hash and idempotent D1 upserts; establish retention duration and approved reviewers; verify Circleback bot identity/scopes on deployed CHUCK token; confirm budget; run existing Phase 1 regression suite. Never copy full meeting content into persistent queue payloads, D1, or application logs.
No new public API, no prospecting action, no production deployment.
