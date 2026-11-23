# CHUCK QBO two-table retirement: release-gated checklist (2026-11-23)

## Business retention policy
- Keep all official numeric QFR QBOs and their original source IDs; QFR owns workbook-synchronized source fields.
- Keep new Slack `YYMMDD-N` Meeting IDs, master approval, recordings and Journey history.
- User excludes old A-series test/pilot records from the *new operational migration requirement*. Do **not** reinterpret this as permission to discard shared audit/security evidence or any official QBO.
- There are ten legacy intake-only test records and 49 intake events without official master records. They need not become official achievements. Preserve a verified D1 recovery snapshot before any physical retirement.
- `qbo_records` remains the source of truth for Meeting/NDA/RFQ master data; `qbo_activity` holds only Meeting Journeys. Admin/security/audit tables are independently protected.

## Stage A — compatibility (non-destructive, strict OFF)
- [x] New master and Meeting Journeys populated; source event/task field-by-field parity audited.
- [ ] LYNX QBO archive preview must resolve canonical submission evidence (LYNX PR #114).
- [ ] Replace Data Engine Championship source certification and performance pending-count queries that still reference legacy intake tables. Keep the Championship release locked.
- [ ] Replace SQL views: `chuck_meeting_ops_timeline`, `meeting_outcome_unified_history`, `qbo_tracker_test_enriched`, `v_canonical_qbo_evidence`, `v_identity_qbo_historical_evidence`, `v_identity_qbo_intake_current`, `v_identity_qbo_intake_persisted`, `v_identity_stage3_reconciliation`. Preserve permissions and visible output columns.
- [ ] Inventory/check each active D1 trigger and every deployed Worker; no production path may require a retired table.
- [ ] Prove no new Slack intake, approval or reminder writes appear in old tables during a controlled strict-mode pilot.

## Stage B — acceptance and reversible activation
- [ ] Verify the exact deployed CHUCK commit, all Worker bindings and signed D1 recovery bookmark.
- [x] Test the post-cutover insert trigger against exact production `qbo_records`/`qbo_activity` DDL in disposable Cloudflare D1 (2026-11-23). Inserted a new CHUCK Slack Meeting, historical QFR Meeting, and NDA without any legacy intake/event tables: 2 correctly typed Meeting Journeys, 0 NDA Journeys, 0 foreign-key violations. Disposable QA D1 deleted. Full workflow acceptance remains separate.
- [ ] Test authorized Slack Meeting form `YYMMDD-N`, ATL/TL approval/rejection and delivery, reschedule/identity change, SDR reminder due/claim/retry, OPS stage, PM QFR/CHUCK correction, and NDA/RFQ master-only approvals.
- [ ] Test real LYNX QBO view/archive preview, check immutable QFR identity and dual-source precedence.
- [ ] Demonstrate rollback for a QBO created **after** strict mode activation; simply turning the flag off is NOT a valid rollback until that is proven.
- [ ] Enable `CHUCK_QBO_STRICT_TWO_TABLES_ENABLED` only after the above gates; monitor production actual writes and task retries.

## Stage C — physical retirement (separate approved transaction)
1. Capture D1 recovery bookmark and dump / verify restoration of old schema, rows and triggers.
2. Apply reviewed canonical-only insert trigger and recreate all dependent views. Disable/remove all six `trg_qbo_twotable_shadow_*` triggers.
3. Prove 0 deployed Worker/SQL view/trigger/foreign-key references to each candidate.
4. Retire obsolete QBO intake and Meeting OPS compatibility tables in small groups, verifying QBO total, Meeting Journey 1:1, JSON integrity, FK check, new read/write smoke checks after each group.
5. Retain `qbo_admin_*`, the legacy allocator until it is no longer called (e.g. NDA/RFQ A-series), and independently required audit/identity/recovery tables.

## Release stop conditions
- Any missing Meeting Journey; failed D1 FK, JSON, signature, tenant/role or ownership test.
- Any newer QBO missing after rollback; any duplicated Slack notification or reminder.
- Any deployed service still referencing a table being dropped.
- Any unverified master or approval history delta that affects official QBO attribution.

**Status when written:** preparation only, strict flag remains off. No production `DROP TABLE`, no removal of historical QFR, and no A-series deletion from master.
