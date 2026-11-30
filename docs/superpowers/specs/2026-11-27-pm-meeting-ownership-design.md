# LYNX PM Meeting Ownership (v1) — 27 Nov 2026

## Intent
Any verified active PM initially assigns an individual responsible PM to any production Meeting from LYNX /PM. The assignee receives a short DM with Client, Company, Prospect and Response ID. Current assignee appears in the meeting register and drawer. QFR and CHUCK meetings use the same canonical qbo_activity row.

## Locked decisions
- Any verified active employee with exact `org_people.role='PM' AND team='APM'` may assign an unassigned production Meeting. Only verified active PMs Baruch Beltran (`U0BFWF3T0H5`) and Pedro Palacios (`U0B07Q1JREX`) may change an existing assigned owner. Karan and all other PMs may initially assign but cannot reassign, including meetings they assigned themselves. CHUCK checks the current owner and uses the existing version + owner compare-and-swap.
- Only active `org_people.role='PM'` AND `team='APM'` may be selected, not APM; no inference from OTP storage role, UI, or name.
- `qbo_activity.assigned_pm_member_id` stores the durable Slack member identifier. Display names resolve from `org_people`.
- Never change QBO prospect, SDR/ATL, approval, meeting schedule or external QFR workbook.
- Each changed assignment has an append-only Journey event (actor, previous assignee, new assignee, time, request ID) plus a notification outbox row. Same-assignee repeat is idempotent, with optional pending-notification retry, not a fresh assignment.
- Assignments operate on production Meeting rows only. No NDA/RFQ, test-channel, missing QBO or unknown employee records.
- Success/failure of Slack delivery is distinct from success/failure of the saved assignment. Recipient is informed only of a successfully persisted assignment.
- All writes use LYNX verified OTP + active CHUCK role, CSRF same-origin check, internal service authentication, expected qbo_activity.version and qbo_records.updated_at, D1 atomic batch and audited outbound DM.

## Approaches
1. **Selected: CHUCK owns the assignment write + Slack delivery; LYNX is authenticated UI/API adapter.** Reuses canonical D1, existing CHUCK Slack bot, private service binding, future retry/audit. Two repositories but one authoritative workflow.
2. LYNX writes D1 and then separately invokes CHUCK bot: fewer CHUCK changes, but can desynchronize events and messages and duplicate backend business rules.
3. New PM assignment Worker/database: unnecessary infrastructure for one scoped action.

## Interfaces
- D1: nullable `qbo_activity.assigned_pm_member_id TEXT`; `pm_assignment_dm_outbox` with unique request ID and receipt/delivery state.
- LYNX: GET `/api/lynx-auth/pm/pms` (verified active PMs; reassignment independently restricted by CHUCK), POST `/api/lynx-auth/pm/assign` (verified active PMs; reassignment independently restricted by CHUCK); GET existing meeting grids adds `assignedPmName` and `assignedPmMemberId`.
- CHUCK private: POST `/internal/lynx-pm/assign` with Bearer LYNX_ADMIN_BRIDGE_TOKEN; body `{id, actor, requestId, expectedVersion, expectedUpdatedAt, assignedPmMemberId}`.
- UI: optional `Assigned PM` column, named drawer field, PM dropdown for unassigned meetings, reassignment control only for Baruch/Pedro; clear feedback on saved vs Slack-pending state.

## Acceptance
Wrong/disabled/impersonated actor, inactive/APM/unknown assignee, wrong QBO type, test meeting, stale revision and malformed payload fail closed. Valid assignment writes only one event, no duplicate DM on a repeat, and delivers the short DM only after D1 commit. Another authorized change preserves reassignment history. Failing Slack call leaves retryable notification without undoing the owner change. Existing OG login, SDR deny and PM actions remain unchanged.
