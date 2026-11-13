# CHUCK /ops-meeting-update — Test Pilot Runbook

## Form contract

Ops starts `/ops-meeting-update`, selects an approved CHUCK Meeting, and records the result.
The meeting picker defaults to **today in America/Chicago (Central Time)**. The date selector filters available meetings; it **never changes** the original meeting schedule.

- Client, original Response ID, OEM/prospect, date and time come from the selected CHUCK record; they are read-only.
- Prospect showed? YES/NO (required).
- Client showed? YES/NO (required), independent of prospect attendance.
- Rating 1–10 (required if prospect showed; optional otherwise). This Ops rating is **not** the existing SDR/TL QBO rating.
- Notes optional (up to 2000 characters).
- A new submission for an already-recorded attempt is an **audited correction**.
- A reschedule produces a new attempt key. Prior Show / No Show events remain permanent.
- A completed `Show` requires **both** prospect and client attendance. If either is absent, current test tracker gets `verdict=No Show,is_no_show=1` while the independent attendance flags remain in the `OPS_MEETING_OUTCOME` event. The 1–10 rating is still required whenever the prospect attended. The resulting No Show can be rescheduled.
- Existing Response ID, QBO approval, achievement count, and prior attempt events are preserved.

## Pilot safety

This implementation is **only** for approved CHUCK A-series meetings in `qbo_intake_submissions` plus `qbo_tracker_test`. The current `qbo_records` table, QFR workbook, and OS are **never modified**.

Pilot flags (only meetings originally submitted from the QBO test channel can be updated):
- `CHUCK_OPS_MEETING_UPDATE_ENABLED=true`
- `CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID=C0CGFMA9E4E`
- `CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID=U0AVDCE4CNB`

A Slack request must be signed, and the requester must be the configured tester in the configured QBO test channel. Production Ops/PM role authorizations and global rollout are not part of this pilot.

## Slack app setup

1. Add slash command `/ops-meeting-update` to the **same CHUCK Slack app** as `/qbo-reschedule`.
2. Use the existing CHUCK slash-command request URL, ending `/slack/commands`.
3. Keep interactivity at `/slack/interactions`.
4. Run the command in the CHUCK QBO test channel as the configured pilot tester.
5. Select today's meeting or change lookup date and press Continue; choose a listed approved A-series Meeting; submit outcomes.
6. Confirm the original Ops meeting card gets a new **TEST** reply in its thread. Do not treat pilot outcomes as official OS/QFR outcomes.

## Acceptance checklist

1. Confirm today-in-CT default, other-date filtering, dropdown identity matches the selected record, and no meeting schedule changes occur.
2. Prospect YES + client NO + rating 1–10 saves correctly. Missing rating with Prospect YES is rejected in the modal.
3. Prospect NO + client YES saves No Show with optional rating. Verify both attendance fields are independently stored.
4. Verify `qbo_intake_events` contains `OPS_MEETING_OUTCOME`, original meeting schedule, attempt key, actor, timestamp, notes, rating, attendance, and previous outcome on corrections.
5. Confirm `qbo_tracker_test.verdict`, `canonical_status`, `is_show`, `is_no_show` reflect **prospect** attendance only. `is_approved`, Response ID and achievement remain unchanged.
6. Correct the outcome on the same attempt. Validate the correction audit and current projection.
7. For No Show, reschedule with `/qbo-reschedule`; record another outcome. Validate earlier attempt's No Show event persists and a Show attempt blocks further rescheduling.
8. Test same Slack submission retry, stale modal after rescheduling, changed meeting versions, unauthorized channels/users, empty date, invalid rating, unavailable Ops card.
9. Verify no UPDATE/INSERT to `qbo_records`, no workbook changes, and no new QBO achievement.

## Deferred by design

- Historical numeric Response IDs and workbook-only meetings require future official D1 cutover.
- Existing form's `NONE` (meeting not booked through CHUCK) has no selectable QBO record, so the fallback intake needs a **separate unlinked-activity workflow**; do not fabricate a QBO Response ID.
- Cancelled outcomes, additional Ops notifications, and live PM/APM authorization are separate rollout work.

Deployment alone does not register the new Slack command. Live Slack E2E remains required.
