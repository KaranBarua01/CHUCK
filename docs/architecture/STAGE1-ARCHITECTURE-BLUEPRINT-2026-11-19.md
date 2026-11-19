# CHUCK Stage 1 — Architecture Audit, Truth Ownership and Protection Baseline
Captured: 2026-11-19 (UTC); timezone for operations: Asia/Kolkata.
Scope: four business audiences — SDR, COE, PM, Management.
Status: Stage 1 read-only production discovery and governance preparation. This document is NOT a migration or deletion authorization.

## Executive decision

The principal problem is duplicated ownership and fragmented read/write paths, not the existence of 56 tables. New features must reuse canonical identity, authorization and event/data contracts rather than inventing identity or audit subsystems. Tables with legitimate independent transactions or retention policies should remain separate.

### Protected operations
1. COE Cleaner (hash/removal, email and phone exclusion).
2. QBO submission (pilot/rollout status must be verified before any cutover).
3. ATL/TL approval and QBO identity/recording/rating paths.
4. PM meeting outcome and OPS follow-up paths.
Also protect all 14 original tables and Cloudflare/SQLite internal tables. "Do not disturb" includes their triggers, read-models, Worker bindings, and transitive dependencies.

## Production facts: verified read-only

- Live D1 database: injcoedb.
- Tables 56 (14 original protected; 40 newer application; 2 internal).
- 41 SQL views, 44 SQL triggers, 132 indexes.
- Foreign key check returned zero violations at audit time.
- D1 current recovery-bookmark endpoint responded successfully, but a restore was NOT performed or tested.
- Live org_people: 44 active members: SDR 30 (25 SDR / 4 ATL / 1 TL); COE 10 (8 COE / 1 COE_ATL / 1 COE_TL); APM/PM 4 (1 APM / 3 PM).
- Management is NOT a separate active org_people.team. It is an authorization/visibility audience; seven active lynx.read_all grants are not necessarily seven unique management employees.
- user_registry 51; client_registry 56; all 44 active org_people matched numeric identities; all 56 legacy mapped clients matched registry IDs. Seven registry users have no current matching org_people employee record.
- Canonical migration exceptions 39, all PENDING in the recorded summary: 30 UNREGISTERED_CLIENT_OWNER; four SDR_ORG_MANAGER_DRIFT; four SDR_SELF_ATL_REFERENCE; one INCOMPATIBLE_SDR_REPORTING_ROLE. These need human/domain validation and must not be auto-corrected.
- Canonical OPS cutover health: org_people legacy=44/canonical=44/unresolved=0; account_team_mapping 56/56/unresolved=30; sdr_reporting_mapping 30/29/unresolved=9.
- QBO intake 16 submissions (11 approved, 4 pending, 1 rejected); qbo_intake_events 122. qbo_tracker_test 16; 16 tracker IDs match intake submission response IDs; 6 tracker IDs match official qbo_records IDs. qbo_records 2,051; qfr_refresh_runs 55. QBO intake data exists, but business rollout status should not be inferred solely from row counts or flags.
- SAGI call logs 251,463; COE_MASTER 318,397. These change over time.
- mapping_audit_log 43 events (protected original); admin_control_audit_log 0; lynx_admin_mapping_action_audit 0; lynx_admin_full_grants 0.
- Full privileged writes are disabled on deployed LYNX; CHUCK LYNX-admin write bridge disabled; Domain Engine Admin Control writes disabled.
- Only sagi_hourly_aggregates (empty) and account_team_mapping_atl_backup_20261111 (52 rows) showed no code-bundle, view or trigger mention in the initial static scan. They remain **candidates**, not approved deletions.

For exhaustive table counts, bundle-name reference counts, SQL view/trigger references and foreign keys, see STAGE1-D1-DEPENDENCY-MATRIX-2026-11-19.md in this directory.

## Client owner-slot audit: static account ownership is not workflow assignment

A second read-only comparison of account_team_mapping against user_registry established these **56-client source-slot counts**:

| Legacy slot | Nonblank | Nonblank not equal to 0 | Matching numeric User ID |
|---|---:|---:|---:|
| COE | 54 | 54 | 51 |
| SDR | 0 | 0 | 0 |
| ATL | 44 | 44 | 44 |
| APM | 46 | 35 | 19 |
| PM | 0 | 0 | 0 |

The 30 pending UNREGISTERED_CLIENT_OWNER exceptions divide into **27 APM slot references and 3 COE slot references**. Of 46 populated APM slots, 11 are the sentinel value 0 and 16 additional values lack a numeric-user match. These counts must not be interpreted as 27 valid employees missing from user_registry; some are placeholders or invalid references.

The 114 current canonical client_team_assignments are 51 COE, 44 ATL and 19 APM assignments. There are currently no SDR or PM client ownership edges in that table. This is consistent with empty legacy SDR/PM ownership slots, but it does not settle whether the business intends those roles to own accounts.

**Business contract required:** distinguish durable client ownership (account_team_mapping / client_team_assignments) from per-QBO SDR attribution and per-meeting PM/OPS assignment. A QBO submitter or PM outcome actor must not automatically become permanent client owner. No auto-filling of missing SDR or PM owner fields.

## Team-facing operational map

| Audience | Identity / access | Critical input paths | Critical outputs and consumers | Freeze considerations |
|---|---|---|---|---|
| SDR (including ATL/TL hierarchy) | org_people, sdr_reporting_mapping, user_registry, user_reporting_lines, account_team_mapping | QBO Slack form, QBO ratings/approvals, rescheduling and meeting coordination, SAGI | QBO intake/events/tracker, OPS handoff, team leaderboards | Protect active org roles, assigned ATL/TL, approval checks and all QBO identifiers; no auto-role remapping |
| COE (including COE leadership) | org_people, account_team_mapping, user_registry, client_registry, client_team_assignments | COE_MASTER; Cleaner grids/NA DB; verified client scope | Cleaner exclusions and enriched contacts; COE domain intelligence | Protect all Cleaner sources and legacy rights checks, including indirect canonical COE scope |
| PM (technical team code APM, roles APM/PM) | org_people, account_team_mapping, client_team_assignments, LYNX OTP | Approved QBO, meeting handoffs, meeting outcome submission | Meeting ops stage/followups/events; qbo_intake_events; outcome ledger and reporting | Protect PM outcome semantics, booked/actual dates, attendance, approval evidence and update event history |
| Management (cross-team) | LYNX OTP identities/sessions and explicit grants; organizational profile | LYNX dashboards; SDR/COE/PM summaries; canonical owner views; Admin Control read | Account and employee hierarchy, QBO / SAGI analysis, admin audit history | Do not infer access from team or mere membership; Super Admin and read-all permission must remain separately authorized |

**Audience is not authorization**. Each API endpoint needs actual grant and business-scope verification before use.

## Actual existing data flows

### Employee and client identity — transitional dual representation

org_people -> database triggers -> user_registry + user_role_assignments + user_reporting_lines.
account_team_mapping -> triggers -> client_registry + client_team_assignments + owner source references.
sdr_reporting_mapping -> triggers -> user_reporting_lines.
Views such as v_canonical_org_people_current and v_canonical_account_team_current project normalized identities while some compiled Worker paths still directly reference legacy tables.

Decision: permanent numeric User ID belongs to user_registry, numeric Client ID to client_registry; BUT current legacy organizational properties remain a transitional operational authority until reconciliation and consumer cutover are proven.

### SDR QBO to PM outcome

Slack SDR intake -> qbo_intake_submissions -> identity links/tracker/events -> ATL/TL review -> official qbo_records when applicable -> OPS followups/meeting events/outcomes -> reporting and LYNX. QFR workbook is still primary for some historical QBO insights, with CHUCK_QBO_DB_PRIMARY_ENABLED=false. Do not assume all D1 rows are official completed QBOs.

### COE Cleaner

Cleaner master contact facts + Contact_NA_DB / Email_NA_DB + hash_config / cleaner_removal_grid -> Data Engine eligibility/delivery updates. Domain Engine and scope views read COE master. Do not infer that a no-ref legacy table can be removed: original 14 are protected.

### SAGI calls

SAGI external API -> Data Engine sync/backfill cursors -> sagi_call_logs -> LYNX reports. Workspace/client mapping includes legacy source settings and canonical views. Sync and backfill are related but distinct durability concerns; do not merge them solely due to row-count similarity.

### LYNX admin / Management

OTP verified identity -> challenge -> session -> grant check -> management or read-only Admin Control data. Admin writes and Super Admin feature paths are currently disabled. A new centralized audit ledger is proposed for Stage 2, but immutable original mapping_audit_log remains unchanged and authorization grants must not be conflated with audit events.

## Authority matrix — proposals with current production qualification

| Business fact | Proposed permanent owner | Current operational source / qualification | Gate before any exclusive cutover |
|---|---|---|---|
| Employee numeric identity | user_registry.user_id | org_people and verified LYNX identities feed registry | All active users uniquely resolve; seven registry-only users classified |
| Client numeric identity | client_registry.client_id | account_team_mapping supplies account keys and status | Source-key collisions and aliases explicitly verified |
| Current SDR/COE/PM role | canonical contract backed by effective-dated roles | org_people role still operational authority for protected consumers | Role parity, manager parity, protected approvals, documented role mutations |
| Manager hierarchy | user_reporting_lines | org_people and sdr_reporting_mapping write via triggers | Nine reporting disagreements/references classified |
| Client team ownership | client_team_assignments | account_team_mapping supplies operational assignments | 30 unverified owners resolved or explicitly excluded from authorization |
| Slack QBO submission | qbo_intake_submissions | Slack Worker | Submission/RID/idempotency/approval parity |
| ATL approval & QBO event history | qbo_intake_events | Slack QBO review code | Decision sequencing, auth and audit coverage |
| Official QBO analysis | qbo_records + source QFR semantics | QFR workbook truth layer remains important | Historical counts and approved-status parity |
| Meeting outcome | Existing PM workflow records / outcome ledger | qbo_intake_events and meeting_outcome_ledger are not interchangeable today | Attempt/date/attendance/snapshot semantics preserved |
| SAGI calling | sagi_call_logs | SAGI API and Data Engine cursor state | No missing/duplicate calls and repeatable backfill |
| Admin mutation audit | Stage 2 common append-only admin event contract | original mapping_audit_log + dormant newer admin audit tables | Atomic event writes and unified history; retain original table |
| Authorization grants | Explicit grant tables | LYNX auth grants + active roles | No privilege widening and owner-only Super Admin invariants |
| Client intelligence facts | Future shared evidence / typed relationship contracts | Not yet authoritative | Evidence, version and verification contract approved before creating a table |

The authority proposals above are a design decision record, not executed production cutovers.

## Technical target architecture — Stage 1 design, not current implementation

- One versioned User and Client identity contract, with numeric identifiers.
- A read/write domain service per responsibility (employee, client, assignment, QBO, meeting, SAGI, audit); these are CODE modules, not automatically new Workers or tables.
- Transitional adapters keep legacy org sources operational until correctness gates pass.
- Immutable business events remain distinct from current-state rows and access-control grants.
- Store stable IDs, timestamps, statuses, joins, searchable keys and permissions in typed/indexed columns. Small versioned JSON packages only for bounded optional attributes with schema validation.
- Use shared source/evidence references for future Circleback/Market/Client Intelligence. Never promote AI inference to verified fact without evidence state and provenance.
- Reuse existing Cloudflare D1 and Workers. Avoid unnecessary distributed services and double-writes across asynchronous boundaries.
- Every new table requires a defined independent entity lifecycle or integrity/performance need and a recorded architecture decision.

## Architecture requirements (applies to Stages 2–4)

1. No new duplicate identity registry, client registry, grant table or audit ledger per feature.
2. New direct SQL usage should be centralized to approved repository/storage modules.
3. Existing source migrations must not be edited in place; new migrations must be additive and versioned.
4. Never delete or rename the 14 original protected tables.
5. No table drops before Stage 4. Stages 1–3 must eliminate all source/bundle/view/trigger/FK references before Stage 4 deletion.
6. Protected Cleaner/QBO/ATL/PM contract tests and D1 consistency invariants are required before any migration.
7. Security checks must be evaluated by current role, active state, verified identity and explicit permission—not only by presence of user_registry/client_registry record.
8. Any schema changes to existing data require a validated rollback or forward-fix plan.
9. Source-of-truth declarations must distinguish current operational authority from intended future authority.
10. Use a schema-proposal review for new tables; table count is an outcome, not a target.

## Stage 1 protection baseline and tests

Repository tests already exist for:
- Cleaner: tests/removal-grid-eligibility.mjs, tests/removal-grid-mutation.mjs, tests/coe-client-verification.test.mjs (plus Data Engine Cleaner tests).
- QBO: tests/qbo-intake-modal.test.mjs, tests/qbo-approval-routing.test.mjs, tests/qbo-rid-a-series.test.mjs, tests/qbo-company-access.test.mjs, tests/qbo-production-bridge.test.mjs.
- OPS/outcome: tests/ops-meeting-update.test.mjs, tests/meeting-ops-staging.test.mjs, tests/meeting-outcome-ledger.test.mjs.
- Identity/security: tests/canonical-operations-final.test.mjs, tests/lynx-superadmin-owner-only.test.mjs, tests/lynx-admin-mapping-bridge.test.mjs and LYNX's admin-control-read.test.mjs / gateway.test.mjs.

These are identified existing tests, **not claimed to have been executed in this audit**. Stage 3 must add integration tests against realistic D1 fixtures, not rely only on string-matching source assertions.

Read-only database integrity baseline: PRAGMA foreign_key_check yielded no violations; schema and row-count snapshot recorded. Counts are drift indicators, not production acceptance constants (SAGI/COE ingest continues).

D1 recovery: current time-travel bookmark was available via API. Bookmark retrieval does **not** prove an export exists, and no destructive restore test was run. Before Stage 3/4, obtain a verified database export or independent recovery copy and test recovery on a **separate** database. Production rollback must not overwrite unrelated writes after the cutover.

GitHub CI is already configured for PRs with substantial two-Worker checks. New architecture checks should run inside that existing job or by local/manual command, avoiding new high-cost GitHub Actions jobs.

## Scope limits, verification backlog and Stage 1 gate

Confirmed: table schema inventory; row counts; role counts; canonical migration health; static deployed script mentions; SQL references; existing GitHub test filenames; the presence of a D1 time-travel bookmark.

Not yet confirmed: all dynamic and external SQL consumers; actual endpoint authorization per user; authenticated LYNX browser behavior; full dependency closure across nested views; independent restore; all protected tests passing in an isolated replica.

Stage 1 completion requires:
- [x] Baseline inventory of all 56 physical tables and direct D1 SQL dependencies.
- [x] Live team-role counts and preliminary feature-to-team map.
- [x] Preliminary source-of-truth decision record.
- [x] Critical identity exception classifications and explicit migration blockers.
- [x] Initial code/schema governance proposal.
- [ ] Automated architecture gate passing in a real checked-out repository.
- [ ] Protected tests executed against current source revision and reported.
- [ ] Independent backup/export and non-production restore verified.
- [ ] All dynamic/external consumers and LYNX effective access paths audited.
- [ ] 39 canonical reconciliation exceptions classified by evidence and business owner.

No Stage 2 cutover or Stage 4 deletion is authorized by this report.
