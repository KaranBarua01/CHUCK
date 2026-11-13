# CHUCK company-wide QBO command rollout

Command invocation policy (roles verified from active org_people and SDR reporting mappings):

| Command | Role | Allowed Slack origin |
| --- | --- | --- |
| /qbo-form | Active mapped SDR | CHUCK direct message or configured SDR/ATL team channels |
| /qbo-reschedule | Original SDR or active SDR ATL/TL | CHUCK direct message or configured SDR/ATL team channels |
| /ops-meeting-update | Active PM/APM | CHUCK direct message or #ops-meetings |
| /find-meeting | Active SDR/ATL/TL/PM/APM | #ops-meetings or #meeting-confirmations only |

Production channel IDs come from CHUCK_QBO_ATL_CHANNELS_JSON (three existing ATL team channels) and optional CHUCK_QBO_SDR_TEAM_CHANNELS_JSON. Slack commands remain signature-verified.

QBO approval messages continue to #qbo-approval; ATL handoff remains in assigned ATL channel; Ops handoff remains in #ops-meetings; meeting confirmation alerts remain in #meeting-confirmations. Invocation channel never determines notification destination.

CHUCK_QBO_COMPANY_ROLLOUT_ENABLED is the single access gate; CHUCK_QBO_PRODUCTION_WRITE_ENABLED remains independently required for the official D1 writer. New official writes are limited to approved A-series records from active mapped SDRs in authorized DM/team origins. The test channel is explicitly excluded from live official writes. Existing 51-column qbo_records upsert never overwrites QFR-owned numeric IDs or OS-owned fields.

Known limitations: Historical numeric QFR Response IDs are not supported for /qbo-reschedule and /ops-meeting-update. NONE/unlinked meetings are not supported. Workbook scheduled QFR refresh remains active until a separate D1-primary read cutover.

Live acceptance: submit one real mapped SDR Meeting from CHUCK DM and one SDR team channel; verify ATL card + pending approval; approve and verify one CHUCK_SLACK qbo_records row per Response ID; confirm Ops handoff; reschedule and verify the same ID; update outcome as PM/APM; verify /find-meeting in the two authorized channels. Try invalid roles/channels to confirm denial. Check production vs test source separation and verify no duplicate achievements.

Rollback: Disable CHUCK_QBO_COMPANY_ROLLOUT_ENABLED while investigating; retain existing QBO test-channel flag, D1 audit rows and historical QFR records. Rollback the Worker if appropriate. Never delete a canonical record to undo a Slack command.
