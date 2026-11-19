# CHUCK Stage 1 — Business Data Catalog (All 56 Tables)
Captured 2026-11-19. Complements STAGE1-D1-DEPENDENCY-MATRIX-2026-11-19.md.

**Reading this catalog:** "Source / writer" is the current architectural source or observed code integration, **not** proof of every individual production write. "Used by" describes intended business consumers and their code paths; authorization must be separately enforced. "Review" is never permission to delete. Row counts are snapshots.

**Business audiences:** SDR includes SDR, ATL and TL; COE includes COE, COE_ATL, COE_TL; PM includes APM/PM; Management is cross-team authorization and reporting, not a separate org_people team.

## A. Protected original Cleaner tables — 8

| Table (rows) | Source / writers | Information held and consumers | Decision |
|---|---|---|---|
| COE_MASTER (318397) | Original COE contact records; Data Engine Cleaner operations update permitted outcomes | Contact/prospect identity, delivery outcome and cleaning status; COE, Data Engine and Domain Engine | ORIGINAL PROTECTED; operational Cleaner dependency |
| Contact_NA_DB (211) | Cleaner call/contact rejection flow | Unusable phone/contact references; COE eligibility and suppression | ORIGINAL PROTECTED |
| Email_NA_DB (5335) | Cleaner email delivery/error flow | Unusable or bounced emails; COE eligibility and suppression | ORIGINAL PROTECTED |
| cleaner_removal_grid (9) | Cleaner policy and hash-removal decisions | Contact/hash exclusion grid; Data Engine | ORIGINAL PROTECTED |
| hash_config (20) | Cleaner configuration | Hash policy/verification settings; Data Engine | ORIGINAL PROTECTED |
| email_directory_grid (64) | Historical COE email-directory source | Legacy directory information; no direct deployed Worker use detected | ORIGINAL PROTECTED; legacy purpose review only |
| QBO_NA_DB (565) | Historical QBO exclusion source | Legacy QBO exclusion data; direct deployed Worker consumer not detected | ORIGINAL PROTECTED; legacy purpose review only |
| COE_MASTER_DUPLICATE_BACKUP_20261004_V2 (4) | Historical duplicate-contact backup | Preserved original backup data | ORIGINAL PROTECTED |

## B. Protected original organization and QFR tables — 6

| Table (rows) | Source / writers | Information held and consumers | Decision |
|---|---|---|---|
| org_people (44) | Legacy employee creation/updates; LYNX admin paths when enabled; Slack organization operations | Active employee team/role/manager; role-based authorization for SDR, COE, PM; canonical triggers | ORIGINAL PROTECTED; transitional authority for current operational roles |
| account_team_mapping (56) | Original client ownership operations | COE/SDR/ATL/APM/PM client assignments; canonical triggers, LYNX, reports and QBO scope | ORIGINAL PROTECTED; transitional operational ownership authority |
| sdr_reporting_mapping (30) | Original SDR hierarchy maintenance | SDR-to-ATL/TL reporting; routing and canonical triggers | ORIGINAL PROTECTED; protect ATL approval |
| mapping_audit_log (43) | Original org/account mutation writers | Actor, before/after field changes, timestamps; Management audits | ORIGINAL PROTECTED; historical evidence must remain intact |
| qbo_records (2051) | QFR refresh and eligible CHUCK-approved QBO operations | Official and historical QBO information; SDR/PM/Management reporting | ORIGINAL PROTECTED; official QBO semantics not interchangeable with raw intake |
| qfr_refresh_runs (55) | Scheduled or manual QFR refresh | Refresh status, run times and count/freshness evidence; management analytics | ORIGINAL PROTECTED |

## C. New canonical identity and relationship tables — 9

| Table (rows) | Source / writers | Information held and consumers | Initial decision |
|---|---|---|---|
| user_registry (51) | Employee/verified LYNX identity onboarding; org_people triggers | Stable numeric User ID, profile observation; identity joins | KEEP; primary ID, not sole current role authority |
| client_registry (56) | Verified account registration; account_team_mapping triggers | Stable numeric Client ID and account key | KEEP; primary ID |
| user_role_assignments (44) | org_people role trigger history | Effective-dated role history; future canonical role reads | KEEP; reconcile dates and source ownership |
| user_reporting_lines (61) | org_people and sdr_reporting_mapping triggers | ORG_MANAGER, SDR_ATL, ATL_TL relationships; leadership and authorization | KEEP; 9 unresolved reporting issues require classification |
| client_team_assignments (114) | account_team_mapping canonical sync | Effective-dated COE/SDR/ATL/APM/PM ownership | KEEP; verify owner identity first |
| canonical_client_owner_source_refs (280) | Original mapping fields, captured by triggers | Raw source references and identity evidence; SQL views | KEEP during owner reconciliation; later review storage |
| canonical_migration_exceptions (39) | Canonical migration validation/triggers | Unresolved identity and role conflicts; management reconciliation | KEEP until 39 issues classified and resolved |
| canonical_sync_events (0) | Nine legacy-to-canonical triggers | Sync event journal, currently empty | REVIEW; SQL trigger dependencies remain |
| client_verified_aliases (0) | Intended manually verified alias registrations | Controlled client naming equivalence; canonical view and triggers | REVIEW; no unverified automatic aliases |

## D. New QBO, meeting and reporting tables — 12

| Table (rows) | Source / writers | Information held and consumers | Initial decision |
|---|---|---|---|
| qbo_intake_submissions (16) | SDR Slack form | Submitted QBO payload, assigned approvers, approval status; SDR/ATL/TL/Management | PROTECT WORKFLOW |
| qbo_intake_events (122) | Slack submission/review/OPS callbacks | Submission, rating, approval, rejection, reschedule, recording and outcome history | PROTECT WORKFLOW |
| qbo_intake_identity_links (16) | Canonical identity linkage via triggers/views | Numeric user/client links for intake | PROTECT DEPENDENCY |
| qbo_intake_identity_correction_audit (0) | QBO numeric identity correction process | Append-only correction history with protective triggers | PROTECT DEPENDENCY |
| qbo_rid_sequence (1) | CHUCK QBO intake | Response-ID allocation | PROTECT DEPENDENCY |
| qbo_tracker_test (16) | CHUCK QBO compatibility workflow | Live compatibility tracker despite _test suffix; all 16 IDs match intake | PROTECT DEPENDENCY; potential overlap only after parity audit |
| chuck_meeting_ops_stage (7) | Slack/OPS meeting coordination | Current confirmation and handoff stage | PROTECT PM / SDR WORKFLOW |
| chuck_meeting_ops_followups (7) | Slack SDR and OPS follow-up scheduling | Tasks, dates and completion status | PROTECT PM / SDR WORKFLOW |
| chuck_meeting_ops_events (7) | Meeting coordination actions | Meeting timeline and evidence | PROTECT PM / SDR WORKFLOW |
| meeting_outcome_ledger (0) | QFR meeting outcome write path | Independent meeting-attempt outcomes; referenced by code/views/triggers | PROTECT PM WORKFLOW; zero records does not imply redundant |
| chuck_report_pilot_runs (3) | CHUCK scheduled report pilot | Run metadata / report history | REVIEW shared reporting infrastructure later |
| chuck_report_sod_meetings (16) | CHUCK start-of-day meeting snapshot job | Daily meeting snapshots | REVIEW later; live dependencies exist |

## E. New LYNX authentication and administrative tables — 11

| Table (rows) | Source / writers | Information held and consumers | Initial decision |
|---|---|---|---|
| lynx_otp_identities (38) | Verified LYNX onboarding | Login identity and Slack linkage | KEEP SECURITY |
| lynx_otp_challenges (14) | LYNX OTP request and validation | Temporary challenges, attempts, expiry | KEEP SECURITY |
| lynx_otp_sessions (14) | LYNX session issuance/revocation | Sessions and session validity | KEEP SECURITY |
| lynx_otp_access_grants (1) | Controlled administrative granting | Current lynx.admin permission | KEEP SECURITY |
| lynx_management_read_grants (7) | Controlled management granting | Current lynx.read_all access | KEEP SECURITY |
| lynx_qbo_record_grants (1) | Controlled QBO granting | Current QBO record read permission | KEEP SECURITY |
| lynx_admin_full_grants (0) | Owner-only Super Admin grant process | Full Super Admin permission; protective owner-only triggers | KEEP SECURITY; feature not active |
| lynx_admin_mapping_action_audit (0) | Disabled privileged mapping-write path | Admin actor, before/after JSON and idempotency evidence | CONSOLIDATION CANDIDATE, not currently writable in production |
| lynx_admin_mapping_write_guard (0) | Disabled mapping-write integrity path | Request-step guards | REVIEW; integrity control is not an audit event |
| lynx_admin_role_versions (0) | Disabled admin role-write path | Role concurrency/version markers | REVIEW; concurrency control is not an audit event |
| admin_control_audit_log (0) | Disabled Domain Engine / LYNX Admin Control | Account/SDR mutation snapshots with immutable triggers | CONSOLIDATION CANDIDATE; audit format differs from other ledgers |

## F. SAGI calling infrastructure — 6

| Table (rows) | Source / writers | Information held and consumers | Initial decision |
|---|---|---|---|
| sagi_call_logs (251463) | SAGI API via Data Engine | Per-workspace call identity, date/time, disposition, duration; SDR/Management metrics | KEEP; primary calling records |
| sagi_sync_state (33) | Data Engine incremental synchronization | Per-workspace forward sync cursor and status | KEEP; reliability-critical |
| sagi_backfill_state (33) | Data Engine historical ingestion | Per-workspace historical import cursor | KEEP; separate lifecycle |
| sagi_workspace_mapping (33) | Workspace configuration and account linking | SAGI workspace to client account; canonical view | REVIEW; first verify mapping parity |
| sagi_legacy_source_settings (56) | Original account-based source settings captured through triggers | Independent SAGI source settings and parity checks | REVIEW, no early deletion |
| sagi_hourly_aggregates (0) | Intended precomputed aggregation | No rows; no deployed Worker/view/trigger token match | STAGE 4 CANDIDATE only after confirmation |

## G. AI history and later backup — 2

| Table (rows) | Source / writers | Information held and consumers | Initial decision |
|---|---|---|---|
| chuck_ai_usage_events (54) | CHUCK AI planner/conversation operations | AI usage categories and operational monitoring | KEEP for usage observability |
| account_team_mapping_atl_backup_20261111 (52) | Historical ATL assignment backup | Snapshot of original ownership mapping | ARCHIVE candidate, never delete before validating rollback/retention |

## H. Internal database structures — 2

| Table | Source | Information | Decision |
|---|---|---|---|
| _cf_KV | Cloudflare | Internal D1 metadata; row count is not queryable through ordinary app D1 query | NEVER TOUCH |
| sqlite_sequence | SQLite | Autoincrement sequence values | NEVER TOUCH |

## Consolidation hypotheses: evidence required, not conclusions

1. **Identity:** numeric registries and original mapping tables overlap intentionally during migration. Do not merge until canonical source validation and all protected consumer parity pass.
2. **Audit:** admin_control_audit_log and lynx_admin_mapping_action_audit are empty and partly overlapping. A common append-only audit writer could replace both, while retaining mapping_audit_log and protecting grant tables.
3. **QBO:** submissions, compatibility tracker and official records overlap by Response ID but are different lifecycle objects. Do not compress before verifying approvals, QFR ingestion, idempotency and PM outcomes.
4. **SAGI:** separate incremental and backfill cursors serve different failure/replay modes; consolidation is not justified merely by equal row counts.
5. **Reporting:** SOD snapshots and report-run ledgers have different event and snapshot semantics; review whether a shared reporting service can reduce code duplication.
6. **Unused tables:** sagi_hourly_aggregates and ATL backup are the strongest initial physical retirement candidates. Even these require explicit Stage 3 dependency and archive gates.
7. **Migration support:** 39 exceptions and 280 source references are evidence systems, not cosmetic tables. Removing them prematurely would make the canonical migration less verifiable.

## Physical architecture principle

Keep indexed typed columns for permanent IDs, foreign keys, status, actor, timestamps, security flags, query predicates and source provenance. Use small bounded JSON only for optional attributes not requiring relational integrity or high-frequency filtering. A smaller physical table count is desirable only when the resulting system is more reliable, understandable and efficient.

## Stage 4 rule

This catalog cannot authorize Stage 4 deletions. Stage 4 is **DROP only**. Stage 3 must already have removed every live code, view, trigger, foreign-key and external dependency, preserved necessary history and proven production equivalence with a tested recovery path.
