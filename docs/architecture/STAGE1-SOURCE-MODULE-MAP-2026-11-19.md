# CHUCK Stage 1 — Source-Module Dependency Map
Date: 2026-11-19.
Scope: source-code files inspected through connected GitHub and live deployed Workers.
Purpose: identify code touchpoints for Stage 2/3; not a permission to change them.
Companion: STAGE1-D1-DEPENDENCY-MATRIX-2026-11-19.md.

## 1. SDR and ATL/TL QBO path — chuck-automation

| Module | Observed table tokens | Business responsibility |
|---|---|---|
| chuck-automation/src/features/qbo-intake/store.js | qbo_intake_submissions, qbo_intake_events, qbo_records, qbo_tracker_test | Persist pending intake and compatibility state |
| chuck-automation/src/features/qbo-intake/approvalStore.js | same four QBO tables | Rating and meeting approval mutations |
| chuck-automation/src/features/qbo-intake/approvalWorkflow.js | qbo_intake_events | Active reviewer role/permission decisions, Slack cards, routing and recordings; QBO review flags |
| chuck-automation/src/features/qbo-intake/qboProductionWriter.js | sdr_reporting_mapping, qbo_intake_submissions, qbo_intake_events, qbo_records, qbo_tracker_test | Approved QBO production compatibility writer and canonical reads flag |
| chuck-automation/src/data/db/qbo/operationalReader.js | qbo_records, org_people, account_team_mapping | QBO operational/business analytics; source of shared reads |
| chuck-automation/src/features/qbo-intake/meetingOpsStage.js | qbo_records, chuck_meeting_ops_stage, chuck_meeting_ops_followups, chuck_meeting_ops_events | Meeting state, confirmations, follow-up tasks and timeline |
| chuck-automation/src/features/qbo-intake/opsMeetingOutcomeStore.js | qbo_intake_submissions, qbo_intake_events, qbo_records, qbo_tracker_test | PM/OPS meeting outcomes and audit |
| chuck-automation/src/features/qbo-intake/meetingOutcomeLedger.js | qbo_records, meeting_outcome_ledger | Distinct QFR meeting-attempt outcome event ledger |

**Critical consequence:** "qbo_tracker_test" is not safely removable despite its name. QBO-intake storage, approval, PM outcomes and production writer all refer to it. The currently empty meeting_outcome_ledger has live SQL-code dependencies.

**Tests already present (not executed in Stage 1):** qbo-intake-modal.test.mjs, qbo-approval-routing.test.mjs, qbo-company-access.test.mjs, qbo-production-bridge.test.mjs, meeting-ops-staging.test.mjs, ops-meeting-update.test.mjs, meeting-outcome-ledger.test.mjs.

## 2. Organizational and canonical data

| Module | Observed table tokens | Impact |
|---|---|---|
| chuck-automation/src/data/db/organization/store.js | org_people, account_team_mapping, sdr_reporting_mapping | Legacy-compatible employee/client/manager operations and feature-flagged canonical reads/writes |
| chuck-automation/src/data/db/organization/canonicalWriteStatements.js | org_people, account_team_mapping, user_registry, client_registry, user_reporting_lines, client_team_assignments | Coordinated legacy/canonical write statements |
| chuck-automation/src/features/admin/lynxBridge.js | org_people, account_team_mapping, sdr_reporting_mapping, lynx_admin_mapping_action_audit, lynx_admin_role_versions | Privileged admin bridge, canonical admin reads and gated writes |
| chuck-automation/src/identity/accountRegistry.js | Re-export wrapper | Identity abstraction; inspect imported implementation before editing |

This organization domain is the highest-leverage Stage 2 refactor point. The original organizational sources are protected; new services must preserve their current read/write contracts until canonical parity is established.

## 3. COE Cleaner (protected)

| Module | Observation | Impact |
|---|---|---|
| chuck-data-engine/src/features/coe/cleaner/engine.js | Deterministic Cleaner transformation; source file identical to matching Automation module | Preserve exact Cleaner decisions |
| chuck-data-engine/src/data/db/cleaner/d1Pipeline.js | D1 historical-contact processing; roughly 99% line overlap with Automation counterpart | Very likely overlapping maintenance surface |
| chuck-automation/src/data/db/cleaner/d1Pipeline.js | Separate almost-identical implementation, not the same file | Do not consolidate without calling-path and output parity checks |
| chuck-data-engine/src/features/coe-cleaner/d1Pipeline.js | Re-export wrapper, not a complete implementation | Avoid double-counting wrapper as independent storage logic |

The shared source name is NOT proof that the two Workers execute the same branch of code. Confirm production routes and flags. No Cleaner code or Cleaner tables should change during Stage 1.

## 4. SAGI (SDR and Management)

| Module | Observed table tokens | Impact |
|---|---|---|
| chuck-data-engine/src/features/sagi/ingest.js | sagi_call_logs, sagi_sync_state | Incremental ingestion and deduplication |
| chuck-data-engine/src/features/sagi/backfill.js | sagi_sync_state, sagi_backfill_state | Historic import, cursor management and recovery |
| chuck-data-engine/src/features/sagi/hourlySync.js | No direct table token in file; delegates to sync/backfill | Scheduled orchestration |
| chuck-data-engine/src/features/sagi/gateway.js | Aggregate endpoint and gateway logic | Scoped SAGI reads |
| chuck-data-engine/src/features/sagi/storage/schema.js | SAGI schema support | Inspect if adjusting SAGI storage |

**Do not merge** sagi_sync_state and sagi_backfill_state simply because both currently contain 33 rows. They protect different processing lifecycles and retry modes.

## 5. LYNX and Management

| Module | Observation |
|---|---|
| lynx/src/integrations/lynx-otp/admin-control-read.ts | Contains original SQL projections from account_team_mapping, org_people and sdr_reporting_mapping, alongside canonical-view variants. Requires valid OTP session and grant check in owning Worker. |
| lynx/src/integrations/lynx-otp/admin-control-plan.ts | Intended Admin Control plan; not evidence privileged writes are enabled |
| lynx/src/integrations/lynx-otp/qbo-record-read.ts | QBO read integration |
| lynx/src/integrations/lynx-otp/gateway.ts | LYNX API gateway/client integration |
| chuck-automation/src/features/admin/lynxBridge.js | CHUCK backend admin bridge with disabled administrative write flags |

Actual current grants and business-scoped authorization must be checked in the backend; management visibility cannot be determined solely by org_people.team or by user_registry presence.

## 6. Mirrored code inside both Workers

Inspection compared the default-branch files of chuck-automation and chuck-data-engine:

| Relative module path | Source comparison | Risk |
|---|---|---|
| src/features/coe/cleaner/engine.js | Identical GitHub blob SHA; 100% same bytes | Duplicate bundled source; future drift possible |
| src/data/db/cleaner/d1Pipeline.js | Different blob SHA, approx. 99% rough shared-line overlap | Potential divergent Cleaner maintenance |
| src/data/db/organization/store.js | Different blob SHA, approx. 92% rough shared-line overlap | Critical organizational rules can drift |
| src/data/db/qbo/operationalReader.js | Different blob SHA, approx. 90% rough shared-line overlap | QBO reporting/business logic can drift |

Overlap estimate is a set-of-lines comparison, not an execution trace, full diff, or semantic equivalence. Stage 2 should designate a single source module or independent versioned contract per business responsibility, not blindly delete duplicated files.

## 7. Missing evidence before authorizing Stage 2 cutover

- Full dynamic SQL coverage and all Worker route-to-file resolution.
- Domain Engine source repository mapping. Its **deployed bundle** was inspected for table tokens, but connected source repository resolution is incomplete.
- Any external scripts, Circleback/QFR jobs or non-Worker direct D1 readers/writers.
- LYNX browser/runtime permission tests for each of the four team audiences.
- Realistic clean-room migration test for protected QBO and COE paths.
- The source-of-truth meaning of currently empty SDR and PM account-team slots.

Source module mapping is stronger than a table-name-only scan, but remains incomplete until these gaps are closed.
