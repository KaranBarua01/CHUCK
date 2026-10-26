# MI07 index decision — pending, no migration executed

The selected implementation is the guide's **bounded R2-only branch**. No D1 connection, schema creation or query is part of the new handlers. No remote or local D1 migration was run, and no source/Domain Engine table was altered.

Future owner review may approve exactly three additive tables in existing chuck-intel-db: intel_workspace_records, intel_workspace_links, intel_workspace_events. Human source/case reviews remain distinct R2 activities, not a fourth table. No new database is needed.

Before authoring an executable migration, reconcile the supplied proposal to actual accepted record IDs, scope partitions, source/revision hashes and actor-scoped idempotency. Sensitive title previews are not public metadata. Projection must be derived from verified R2 heads; equal revision/different hash is corruption; old replays cannot overwrite newer projections; current revocation always overrides index rows. Missing index must never trigger table creation in a request.

Approval/recovery checklist for the future indexed branch:

1. Obtain explicit three-table and targeted production migration approval, designated owner/change window and account-capacity review.
2. Test the exact additive SQL twice against a disposable local D1 database. Compare sqlite_master/table/index definitions and seed unrelated sentinel objects before/after; inspect query plans for bounded scope/kind/date keyset queries.
3. Fault-inject R2-success/D1-failure and stale/revoked projections. Require idempotent rebuild with no duplicate events and no title delivery before current R2 authorization checks.
4. Capture an owner-managed recovery bookmark/export safely; keep private exports out of Git and delivery artifacts. Approval for local code does not authorize a remote export.
5. Separately authorize migration, deploy and indexed-search activation. Record exact commands/results and coverage checkpoints.
6. If faulty, disable indexed search and use bounded R2 reads. Prefer reviewed forward repair/rebuild. Do not automatically drop tables, alter Domain Engine tables or restore a database without explicit approval.

These indexed-mode tests are **not run or claimed passed** because indexed mode is not implemented/approved in this delivery. There is no synthetic D1 result standing in for a real acceptance run.
