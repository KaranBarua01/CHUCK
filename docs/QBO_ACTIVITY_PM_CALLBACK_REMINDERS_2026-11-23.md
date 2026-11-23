# QBO Journey — PM from activity journal + manually preplanned SDR notifications (2026-11-23)

## Business scope
- **Meeting, NDA, RFQ** all remain retained as QBO master rows and corresponding `qbo_activity` rows.
- Only **approved Meeting QBOs** may be selected in the PM's production `/ops-meeting-update` command.
- Both the date-based picker and direct numeric QFR ID lookup use `qbo_activity` to verify eligibility. CHUCK production lookup additionally verifies `qbo_activity`. `qbo_records` remains authoritative for meeting time, account, original QBO and source ownership.
- The PM's existing role authorization, Slack origin checks, separate QFR immutable meeting outcome ledger and CHUCK outcome history remain in force.

## Actual source data confirmed before changes
- 2,076 QBO master records and 2,076 activity rows; 1,648 Meeting, 205 NDA, 223 RFQ.
- 64 approved Meeting QBOs with actual CT meeting date on or after 2026-11-23; 61 nonterminal at audit time.
- 49 of the 64 have an identifiable SDR owner from active canonical org or approved CHUCK intake. Never assign reminders to unmapped SDRs or to unverified identities.
- Existing 29 `chuck_meeting_ops_followups` reminder tasks previously sent retain `reminder_status='SENT'`. No re-sends, deletions or fake completions.
- Zero verified explicit callback appointments had been provided; don't fabricate any.

## New follow-up rules in Worker code
- **Before meeting:** D2 and D1 on relevant days at 20:00 Asia/Kolkata, preserving the Karan P current D2/D1 day rules.
- **Meeting day:** H2 and H1 at precisely meeting -2 hours and -1 hour (actual verified UTC meeting instant). Only notify if the SDR has **no recorded actual update**, or the latest outcome is `NO_ANSWER` (DNP). A notification alone does not count as DNP or a completed follow-up.
- **Confirmed**: retire remaining planned confirmation reminders. Meeting remains active; PM meeting result is separate.
- **Declined**: retire planned confirmation reminders and retain SDR evidence. Management handles cancellation/escalation separately.
- **Reschedule Requested**: pause/skip reminders on the current schedule; do not change official meeting date without verified reschedule.
- **Callback Requested**: the SDR form displays optional date + time fields labeled IST; if CALLBACK_REQUESTED they are required, future, and before the existing meeting. UTC instant is saved in immutable `chuck_meeting_ops_events`; an idempotent assigned `PLANNED` `CALLBACK` task is created and can be messaged at its due time. This is not a meeting reschedule.
- **Other**: notes are required and routine reminders stop until the next action is clarified.
- All send-time dispatches re-read the latest true completed SDR outcome for the **same schedule_key**. Stale reschedule tasks are skipped without deleting source history.

## QBO Activity projection fixes
- A new additive `AFTER INSERT` trigger for completed SDR task rows fixes a pre-existing gap: the Slack SDR Update flow inserts COMPLETED records, whereas the original activity trigger handled only task-status UPDATE. Display slots `sdr_followup_1..5` now record new actuals.
- Four new nullable activity projection fields show the explicit next scheduled callback/ATL task: `next_sdr_followup_task_id`, `next_sdr_followup_due_at_utc`, `next_sdr_followup_status`, `next_sdr_followup_owner_member_id`. No invented deadlines.
- `v_qbo_activity_sdr_pending` is a read-only Pending task tracker anchored to approved Meeting `qbo_activity`.
- Completed attempt slots are **not** filled for notifications or planned callbacks. The source task and audit history stays immutable. No additional follow-up column is created.
- All Stage 1 ATL follow-up fields from previous merged work remain intact; no duplicate callback record is created if the same Slack modal submission is retried.

## Manual production preplanning
- Source: `chuck-automation/migrations/qbo-activity-manual-reminder-preplan-20261123.sql` applied idempotently in D1 `injcoedb`.
- 159 new future notification slots inserted for 46 upcoming valid Meeting records across 15 identified SDRs. Breakdown: D2 26, D1 41, H2 46, H1 46.
- These are **PLANNED** with `reminder_status='NONE'`; they are not dispatched by the currently running old Worker. The future Worker activates them at the appropriate send-time after rechecking the latest outcome, schedule and record eligibility.
- The 159 planned events were also recorded as immutable `FOLLOWUP_PLANNED` in `chuck_meeting_ops_events`.
- 15 approved Meeting QBOs lacked verified SDR mapping and must not be assigned to a guessed recipient. Of the 49 mapped, some meeting-day slots had already passed or were terminal, yielding 46 upcoming meeting-day reminder pairs.

## Test / operational boundaries
- QA database verified exactly four stage tasks for a future approved QFR Meeting at correct UTC deadlines (including 20:00 IST). Rejected Meeting and NDA did not enter the plan; plan was dormant with audit rows.
- QA inserted actual SDR completed outcome and verified `qbo_activity.sdr_followup_1`; pending callback inserted and status updated to SKIPPED.
- Production migration + manual seed verified; 2,076 master and 2,076 activity rows unchanged, 159 manual tasks with 159 events, 29 old sent reminders intact, zero foreign-key violations.
- Production Worker deployment remains a separate gate; do **not** claim Slack callback form, live send-time conditional logic or PM picker code deployed until `chuck-automation` version changes and end-to-end PM/SDR role-tested.
- Original QFR workbook, QBO source/master, meeting outcome ledgers, SAGI, Championship, roles and Super Admin are untouched.
