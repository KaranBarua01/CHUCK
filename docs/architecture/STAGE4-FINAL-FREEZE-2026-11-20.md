# Stage 4 closure: retain historical mapping archive (2026-11-20)

## Decision
Stage 4 physical cleanup is **closed for its approved scope**. The three
verified-empty, redundant D1 tables were retired and their original DDL is
available at `backups/private/2026-11-20/stage4-three-empty-tables-restore.sql`.
D1 remains 54 tables, 129 indexes, 45 triggers and 42 views, with all 14
protected originals and all 59 historical audit records intact.

The 52-row `account_team_mapping_atl_backup_20261111` table is explicitly
**retained as a protected historical reference**. It is not an outstanding
automatic-deletion task. Its 52 rows have been exported to the private,
versioned `backups/private/2026-11-20/account_team_mapping_atl_backup_20261111.sql`
and restored in an isolated SQLite test with source SHA-256 parity.
The table contains historical account-owner evidence used in Stage 3 to
explain invalid identifiers; deletion saves negligible cost and can erase
useful forensic traceability. Retention is preferable to further reduction.

## Closure acceptance
- Retired only `lynx_admin_mapping_action_audit`,
  `admin_control_audit_log`, and `sagi_hourly_aggregates`, all empty.
- All 27 deployed Workers were scanned and no code references the three
  retired tables. Native D1 export and Time Travel bookmark were obtained.
- D1 foreign-key check: zero violations after retirement.
- No protected original was dropped or retyped. Meeting, QBO, Cleaner,
  SAGI, ATL/PM workflows and other mappings were not rewritten.
- No Super Admin grant or write flag was enabled as part of Stage 4.
- A truly exhaustive inventory of external unmanaged direct-SQL clients is
  not available; this limitation is documented and restoration assets retained.

**Status:** Stage 4 controlled cleanup finished, with historical-backup retention
by design, not a claim that every nonempty table is obsolete.

## Next release (separate)
LYNX owner-only Super Admin readiness requires exact Slack owner identity
verification, independent OTP/base/full grant, a matching secret Worker-to-Worker
bridge, signed preview/fresh OTP, audit/CAS tests and two workers with writes
OFF until an authenticated end-to-end pilot. No raw admin SQL or unconstrained
QBO deletion. These controls are not a substitute for Stage 4 retention.
