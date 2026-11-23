# CHUCK — Approved Meeting PM scope and ATL follow-up dates (2026-11-23)

## Live data verified before deployment

- `qbo_activity` stores **Meeting, NDA and RFQ** QBO master-linked journey rows. Do not remove NDA/RFQ history.
- For this release, PM and SDR scheduling applies **only to approved Meeting QBOs** with actual meeting date on/after **2026-11-23**, not all QBO records created that day.
- Production D1 `injcoedb` had **64** such approved Meeting QBOs, already present in `qbo_activity`; 10 were scheduled Nov 23, 21 Nov 24, 4 Nov 25, 29 later.
- No date/time for an ATL-selected SDR next follow-up existed in source evidence for these meetings. Leave missing fields NULL; do not infer a due date from the meeting time or QFR refresh timestamp.
- Production `CHUCK_OPS_MEETING_UPDATE_ENABLED=true`, `CHUCK_QFR_MEETING_OUTCOME_LEDGER_ENABLED=true` and `CHUCK_CANONICAL_OPS_READS_ENABLED=true`. The existing `/ops-meeting-update` command already selects approved numeric QFR and eligible CHUCK Meeting IDs; it validates authenticated PM/APM role (or authorized admin) and writes append-only outcome evidence.
- An explicit read-only view `v_qbo_activity_pm_meetings_from_20261123` was created for the initial cohort and matches 64 records. The Slack PM command remains role-gated by its own independently verified catalog; the view is not a new grant.

## Implemented changes

`chuck-automation/migrations/qbo-activity-atl-followup-pm-queue-20261123.sql` is an **additive** migration with three nullable fields:
- `stage1_sdr_next_followup_due_at_utc`
- `stage1_sdr_next_followup_owner_member_id`
- `stage1_sdr_next_followup_approval_event_id`

A trigger copies **only a genuine approved Meeting audit event** with `sdr_followup_due_at_utc` into the activity row. Other record types and rejections do not receive a follow-up deadline.

The existing Slack **Approve Meeting** modal adds optional **Next SDR follow-up date (IST)** and **Next SDR follow-up time (IST)**. It requires either both or neither and refuses invalid/past dates. The backend normalizes the chosen IST instant to ISO UTC, and stores it in the immutable approval-event payload. The decision's existing Slack review reply shows the IST follow-up date/time.

When an ATL/TL supplies both fields during actual approval, the existing atomic approval batch creates one idempotent `chuck_meeting_ops_followups` task (`PLANNED`) for the submitting SDR. `contact_method=OTHER` deliberately does not assume a call for email-only accounts. The task does **not** consume one of the five completed follow-up slots. Existing reminder and task mechanisms are preserved; do not promise messaging until end-to-end acceptance.

## Verification and safeguards

- Isolated Cloudflare D1 migration compiled and a synthetic APPROVED Meeting populated the correct UTC timestamp, SDR owner and approval event ID. Synthetic NDA remained unchanged. PM view returned only the Meeting. Task insertion created a `PLANNED` SDR task with explicit owner and due date.
- Production migration applied and read-only PM cohort verified: **64 Meetings**, all approved; no D1 foreign-key violations.
- Existing NDA/RFQ data, all master QBO records, old outcome ledgers, QFR workbook rows and immutable audit histories remain untouched.
- No SAGI, Championship, employee-permission or Super Admin changes.
- GitHub approval-form code requires **production Worker deployment** and a real Slack OTP/role-authorized ATL approval to verify the form, deadline, task persistence and notification. Do not claim this feature is live until deployment and acceptance.

## Acceptance checklist

1. Approved numeric QFR or CHUCK Meeting scheduled on/after 2026-11-23 appears in the PM's existing `/ops-meeting-update` date picker. A non-PM cannot perform the outcome update.
2. The PM's Show/No Show submission updates the outcome ledger/activity projection and retains previous corrections, without changing original Response ID.
3. ATL approval form shows optional IST SDR follow-up date and time. Entering one without the other is rejected.
4. Approved Meeting with both fields creates exactly one assigned `PLANNED` task and the activity row records the normalized UTC time, SDR ID and approval event ID.
5. Rejected Meeting, NDA/RFQ, or no due date never creates an ATL-scheduled SDR task.
6. Duplicate Slack submissions cannot create duplicate tasks; original approval status, ID and audit remain intact.
7. Historical QFR meetings are not assigned invented ATL reviewers or next-follow-up deadlines.
