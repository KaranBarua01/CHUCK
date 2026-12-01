# QFR ingestion retirement / D1 primary — 2026-12-01
Owner confirms all new QBO forms and approvals use CHUCK and PM outcomes/reschedules use CHUCK or LYNX. Retain the original Microsoft Forms/SharePoint workbook and legacy import code; no deletions or source ID migrations.
 
## Production preflight (read-only)
- Last registered QFR publication SCHEDULE_202612010930: Success, 0 inserted, 938 updated, 0 failed, 938 rows matching the run; no Running lease at inspection.
- Master inventory at inspection: 2,163 rows (40 CHUCK Slack, 941 QFR/other legacy refresh, 1,182 historical). 1,731 Meeting rows, no missing Meeting Journey. Three QFR rows were retained from earlier refreshes (438, 952, 999); not deleted or relabeled. Historical and test-labeled records remain in storage. Existing canonical eligibility and authorization policies are unchanged.
- 113 known client labels; busiest stored CT day 24 meetings, below existing lookup limits. November EOD 276 eligible booked-date QBOs.
- Upcoming unapproved or rejected imported Meetings: 1124, 1164, 1133, 1174, 343, 1176. 1174 has conflicting source approval fields. These require normal authorized review; this release must not approve them or repair master/activity fields.

## Change
Set CHUCK_QBO_DB_PRIMARY_ENABLED=true and CHUCK_QFR_SCHEDULED_REFRESH_ENABLED=false. Preserve existing primary read contract and existing direct QFR writer guard; also block entry to manual/scheduled reconciliation before lease, workbook load, legacy Ops handoff, or journal writes. Retain shared cron slots because independent NDA recovery uses them. Keep all existing scheduled report slots, journal idempotency, channel routing, eligibility and detail threading. Management EOD and private preview read the canonical D1 view directly in primary mode; actual D1 failures still withhold a report. Legacy flag-off behavior remains for a reviewed recovery.
 
Correct direct meeting detail validation for D1 watermark versus record source ID, with exact ID/date/client/company checks and existing DM restrictions. Status messages distinguish archived QFR import timestamp from live D1 activity. New CHUCK operational QFR reschedule receipts no longer request workbook sync in primary mode; external calendar reconciliation remains independent. No LYNX or Data Engine changes, no schema or source-record mutation. LYNX's existing workbook-reconciliation explanatory copy is not changed in this release.

## Release gate
Full candidate checks, exact merged main build, compare all bindings/runtime to live (only two intended variable values may differ), check no current import lease and latest complete snapshot, preserve every other cron/service/secret binding, then promote. Verify actual live configuration, private EOD preview (no additional QFR run), read-only canonical counts and Slack authenticated genuine meeting/detail and booking/approval smoke tests. Do not generate synthetic production QBOs or duplicate company EOD. Monitor the next genuine report and confirmation cycle. Do not claim end-to-end verification from mocked tests.
 
## Recovery
Keep the exact prior version recorded, but do not roll back blindly to an importer that can rewrite newer operational records. Prefer a corrective D1-primary version. Any reactivation of workbook ingestion requires separate source reconciliation and explicit approval. No physical schema/table removal or credential revocation in this cutover.
