# Stage 4 — Empty Table Retirement (2026-11-20)

## Scope

The first controlled Stage 4 batch retires **only** these three empty, no-longer-used tables in production D1 `injcoedb`:

- `lynx_admin_mapping_action_audit` (0 rows; obsolete after unified audit migration)
- `admin_control_audit_log` (0 rows; obsolete after unified audit migration)
- `sagi_hourly_aggregates` (0 rows; no current reader/writer)

Do **not** delete `account_team_mapping_atl_backup_20261111` (52 historically significant rows), `mapping_audit_log`, the 14 protected originals, or `canonical_sync_events` and its dependent triggers.

## Evidence-based preflight

- All **27** deployed Workers inspected; none contains these table identifiers. D1 binding owners were inspected.
- Database `sqlite_master`: no views or cross-table triggers referencing the three tables. Two immutable triggers belong solely to the empty `admin_control_audit_log` and retire with it.
- `PRAGMA foreign_key_list` on all three target tables returned no outbound edges; other table DDL has no incoming REFERENCES to them; no active cross-table indexes.
- Rows: 0/0/0. `PRAGMA foreign_key_check`: no violations.
- D1 targeted native export completed at bookmark `000007ca-00000000-00005129-025f34c4f46be9ddbc2b9010caf8433b`.
- Exact pre-retirement restore SQL is stored at `backups/private/2026-11-20/stage4-three-empty-tables-restore.sql`, including 3 CREATE TABLE, 4 CREATE INDEX and 2 CREATE TRIGGER statements.
- Restoration was independently exercised on an ephemeral SQLite database: 3 tables, 4 named indexes, 2 triggers, 0 foreign-key violations and all three tables empty.

## Non-invented limitations

External SQL clients that directly query D1 and are not part of the connected Cloudflare Workers or GitHub repositories cannot be exhaustively enumerated from available tools. No external usage was observed; absence is not absolute proof. This is the residual risk for this small batch; restoration SQL and a native D1 recovery point were retained.

## Production action

Apply **only** these three DROP TABLE statements after a final zero-row guard. Do not run unreviewed historical migrations or use `DROP TABLE CASCADE`.

```sql
DROP TABLE lynx_admin_mapping_action_audit;
DROP TABLE admin_control_audit_log;
DROP TABLE sagi_hourly_aggregates;
```

## Post-release acceptance

Verify: 54 remaining tables, 45 triggers, 129 indexes and 42 views (relative to 57/47/136/42 before), all 14 protected originals, audit count 59, QBO count 2063, COE_MASTER count 318397, 39 resolved/0 pending migration exceptions, 0 FK violations, 0 active super-admin grants. Historical 52-row backup remains.

**Stage 4 is not declared fully complete** by this batch; remaining candidate `account_team_mapping_atl_backup_20261111` is held until explicit retention approval, archival/recovery verification and independent downstream-consumer clearance.

## Executed and verified production result — 2026-11-20

**Executed 2026-11-20T10:11:49Z** via a guarded D1 SQL batch. Three tables were dropped. The three D1 SQL drop statements and initial zero-row guard all returned success.

- **Tables**: 57 → 54. **Views**: 42 → 42. **Triggers**: 47 → 45. **Indexes**: 136 → 129 (4 named indexes plus 3 SQLite autoindexes dropped with their owning tables).
- **Original protected tables**: 14/14 still present.
- **Historical preservation**: 59 `mapping_audit_log` rows; 59 unified admin history rows; 52 historical ATL backup rows.
- **Operational preservation**: 2,063 `qbo_records`, 318,397 `COE_MASTER` records. Meeting 1057 remains Show / 9. Zero invalid APM references in current accounts.
- **Identity/reconciliation**: 39 resolved, 0 pending exception reviews; 0 active Super Admin grants.
- **Database health**: 0 foreign-key violations.
- **Recovery**: D1 Time Travel bookmark captured before drop; exact restore schema committed in the separate private backup file. An isolated SQLite test recreated 3 tables, 4 named indexes, 2 triggers and verified zero rows.
- **No production Worker redeployed**; the changes only removed empty, unused D1 schema objects.

**Residual risk**: unmanaged direct D1 SQL clients are not enumerable from Worker code scans; if any private external consumer expects these table names, the restore SQL is available. This does not constitute a full Stage 4 database cleanup signoff. The nonempty 52-row backup remains until explicit retention authorization.
