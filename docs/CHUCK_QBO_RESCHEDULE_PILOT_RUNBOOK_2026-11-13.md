# CHUCK QBO — AM/PM and /reschedule pilot runbook (2026-11-13)

## Scope and safety

This change is deliberately separate from the future official QBO Tracker / OS cutover.
- Existing workbook/QFR import remains active.
- `qbo_records` is never written by `/reschedule`. Historical numeric Response IDs are not supported by this pilot.
- Only approved, CHUCK-created A-series Meeting QBOs mirrored into `qbo_tracker_test` can be rescheduled.
- The original A-series ID and `is_approved` achievement remain unchanged.
- No DB migration is required for the initial pilot: the existing `qbo_intake_submissions`, `qbo_intake_events` and `qbo_tracker_test` are used.
- `CHUCK_QBO_RESCHEDULE_ENABLED=false` by default. Do not enable this outside a controlled pilot until the checks below pass.

## One-time Slack configuration for the pilot

1. Add Slack slash command `/qbo-reschedule` in the existing CHUCK app, with Request URL using the **same host and path** already configured for `/qbo-form` and `/find-meeting`: `/slack/commands`.
2. Keep the interactivity URL `/slack/interactions`; it already handles new callbacks after Slack signature verification.
3. Ensure bot can post to the original ATL channel, the original Ops channel and `#qbo-approval` and can open modals.
4. Pilot configuration is `CHUCK_QBO_RESCHEDULE_ENABLED=true`, `CHUCK_QBO_RESCHEDULE_PILOT_CHANNEL_ID=C0CGFMA9E4E`, and `CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID=U0AVDCE4CNB`. Only the configured user in the test channel can open the modal. Managers still review identity requests in the existing `#qbo-approval` channel; no production QBO writes occur.

## Required test cases

1. Submit pilot Meeting with **2:30 PM ET**. Confirm intake and test tracker original time, `meeting_datetime_ct`, `meeting_datetime_ist`, and `slot_ct`.
2. Confirm source timezones are readable names. Test standard and daylight-saving dates. Reject nonexistent/ambiguous DST wall times.
3. Verify CT day rollover: **Nov 20, 2026, 12:30 AM ET** belongs to **Nov 19, 2026, 11:30 PM CT** and **Nov 20, 11:00 AM IST**.
4. Approve pilot meeting, wait for both `ATL_CARD` and `OPS_HANDOFF` deliveries. Open `/qbo-reschedule` in the QBO test channel as the configured pilot tester; default selection is today's **CT** date. Change date and verify manual Response ID + exact current prospect email fallback.
5. Change date/time/zone only. Verify immediate update in the same intake row and test tracker, recomputed CT/IST, append-only `RESCHEDULED` event, ATL-card thread reply and a **new** Ops message linking the original Ops card. No new Response ID or achievement.
6. Change name and/or email alongside time. Verify time changes immediately, identity stays unchanged, `#qbo-approval` has Approve/Reject buttons, requester cannot self-approve, any active SDR ATL/TL can decide.
7. Approve identity. Verify original intake/test row identity updates and append-only `RESCHEDULE_IDENTITY_APPROVED` event; ATL thread + new Ops update. Reject another identity request; verify identity remains unchanged and previously rescheduled date/time remains.
8. Mark a test meeting **Show** and verify rescheduling is blocked; test **No Show**, **Cancelled** and repeat reschedules with old attempt status captured in `RESCHEDULED` audit. Verify counts never increase.
9. Test concurrent approvals, repeated Slack callbacks, unauthorised user, inactive mapping, bad/manual ID-email pair, unavailable original cards, and delivery/retry failures.
10. Compare `qbo_intake_submissions`, `qbo_tracker_test`, `qbo_intake_events` and live `qbo_records` counts before and after. **qbo_records must remain untouched by this pilot.**

## Production cutover blockers

- Direct-write path into official `qbo_records` must be designed/tested independently before legacy IDs or old QFR rows can be rescheduled.
- Meeting Finder currently reads the latest **QFR** snapshot; despite CT date correction, it still depends on workbook freshness. Migrate all remaining QFR-dependent consumers before retiring workbook refresh.
- Decide authoritative historical outcome storage and rebooking reconciliation for official table.
- Ensure Slack command is registered, run live E2E tests, monitor D1/Slack failures, and explicitly enable the feature.
- Do not claim Slack command or Cloudflare feature is live based solely on GitHub merge/CI.

## Architecture

`/reschedule` -> signed Slack endpoint -> requester-bound modal -> existing D1 A-series Meeting -> optimistic schedule update with status history event + test mirror update; identity request remains pending in `qbo_intake_events` -> ATL/TL button decision -> approved identity update. Delivery refs `ATL_CARD` and `OPS_HANDOFF` are reused for thread and link. Only new Slack messages, never a new QBO achievement.
