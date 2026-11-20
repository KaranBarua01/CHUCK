# CHUCK Stage 3 — Code Migration and Verification

> **Historical execution checkpoint (pre-final approval).** The 39 pending exceptions and undeployed-code gates described below were accurate at the time of this record, but have since been superseded. Final live status: 39 reviewed/resolved, 0 pending; Stage 3 code deployed in the four main Workers; three empty Stage 4 candidate tables retired by PR #209; 52-row ATL backup deliberately retained by PR #210. Production privileged Admin writes and LYNX full-grant activation remain OFF. See `STAGE3-FINAL-RECONCILIATION-2026-11-20.md` and `STAGE4-FINAL-FREEZE-2026-11-20.md`. Do not execute legacy deletion decisions from this historical plan.

Date: 2026-11-20 (Asia/Kolkata).
Branches: `architecture/stage3-code-migration-20261120` in CHUCK, LYNX and Domain-engine.
This is a release/change ledger, not a declaration that all Stage 3 gates have passed.

## 09 — CHUCK Automation and Data Engine

- CHUCK's existing separate LYNX Admin mapping-action audit and Super Admin role audit are refactored to the common append-only `admin_event_log_v1` created in Stage 2.
- `recordedAdminRequest` reads `request_id`, actor and indexed event context for idempotent retry semantics; no status is inferred from a numeric ID alone.
- `prepareAdminEventStatement` supports `requirePreviousChange:true`, enforcing the same SQLite `changes()=1` compare-and-swap guard immediately after the protected mutation or role-version update.
- Existing `mapping_audit_log` original table and its historical integrity remain unchanged, and the unified read view retains them.
- Both `CHUCK_LYNX_ADMIN_WRITES_ENABLED` and `CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED` must be true before any privileged write can execute. Both remain false in production.
- QBO, Cleaner, meeting outcomes and SAGI hot paths are **not rewritten**; source-of-truth cutovers for conflicted client-owner relationships are explicitly blocked until the 39 exceptions are validated.
- Data Engine continues to consume shared Stage 2 canonical repositories through its existing adapter; protected SAGI and Cleaner operations are unchanged.

## 10 — LYNX and Domain Engine

- LYNX admin history now reads one `v_admin_history_unified_v1` view with bounded history, preserving the old `mapping_audit_log` field-level semantics, null legacy reasons and the existing authorization gate.
- LYNX audit view fails closed when the new ledger or view is missing. It no longer requires `admin_control_audit_log`.
- Domain Engine's old direct admin-write pathway is retired in source and replaced with a 503 response even if the old write flag is set. This avoids a second mutation gateway using hardcoded operator aliases instead of the registered numeric User ID.
- Domain Engine's read-only audit projection now uses the unified view and restricts ATL editors to their own registered Slack member events.
- Neither change grants management, admin or Super Admin access. Domain Engine's current production Admin Control flags are both false.
- **Release gate:** Cloudflare code deployment and build tests must pass in both LYNX and Domain Engine before the old audit table becomes eligible for Stage 4 removal.

## 11 — Data reconciliation and dependency retirement

A new `STAGE3-TABLE-RETIREMENT-GATES-2026-11-20.json` file lists table counts, direct SQL dependencies, code usages, archival and security requirements. No database table is dropped in Stage 3.

Known pending canonical migration exceptions, grouped by immutable input evidence:
- UNREGISTERED_CLIENT_OWNER: 27 APM owner references and 3 COE references.
- SDR_ORG_MANAGER_DRIFT: 4.
- SDR_SELF_ATL_REFERENCE: 4.
- INCOMPATIBLE_SDR_REPORTING_ROLE: 1.
- **Total 39 pending**. These must be classified as legitimate legacy placeholders, exceptions requiring remediation, or authorized verified source updates. Automatic guessing is prohibited.

Consequences:
- Keep original `org_people`, `account_team_mapping`, and `sdr_reporting_mapping` as current operational sources.
- Do not make `user_registry` observations or unresolved `client_team_assignments` evidence into new permissions.
- Do not replace actual QBO submitter/PM meeting responsibility with permanent client-owner assignments.
- Two empty admin logs may become redundant after code migration, but the original protected `mapping_audit_log` must stay.
- `lynx_admin_mapping_write_guard` and `lynx_admin_role_versions` serve concurrency/idempotency and must remain.
- `canonical_sync_events` is empty but is referenced by nine live triggers: **do not delete**.
- `sagi_hourly_aggregates` is empty with no detectable compiled Worker, view or trigger references: initial Stage 4 candidate.
- `account_team_mapping_atl_backup_20261111` contains 52 records and needs a verified durable archive and restore before Stage 4.

## 12 — Regression and production release gate

- CHUCK: Stage 3 tests include SQLite compare-and-swap, active registered actor rejection, append-only event integrity and duplicate-request constraints. Existing Cleaner/QBO/ATL/PM/SAGI regressions remain in the current Cloudflare `check:two-worker` build.
- LYNX: unified audit tests added to existing `npm run build`; full `tsc --noEmit` and Vite build remain.
- Domain Engine: read-only/admin-audit security tests added to existing `npm run build` script; the worker does **not** have an active Cloudflare Git build configuration, so its test/deploy requires explicit independent execution before production cutover.
- Existing production security flags must remain off, and current owner-only Super Admin permission checks must pass.
- Before any Stage 4 deletion: current compiled bundles of four Workers must show zero legacy audit-table refs, historical data must match the union view, FK check zero, Stage 3 backup/export available, and external consumers checked.

## Gate status

A Stage 3 source commit is **not** proof the Worker is deployed. This document must be updated with actual Cloudflare/GitHub PR references and tested version IDs after rollout. If tests or source availability remain blocked, report Stage 3 as partially implemented, not complete.