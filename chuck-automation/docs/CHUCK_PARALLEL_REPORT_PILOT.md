# CHUCK parallel operational reports — D1 pilot

Destination: `#chuck-automation-bridge` (`C0BH0D13GQK`), not the original Power Automate channels.

* 02:00 IST: previous IST date QBO achievements, SDR/COE crew counts, weekly/monthly top three.
* 04:00 IST: previous **America/Chicago business date** meetings and latest verdicts.
* 16:00 IST: current America/Chicago business date approved meetings and verdicts still pending.

Source: `CHUCK_DATA_DB.qbo_records`, `org_people`, `account_team_mapping`; no Championship scoring, admin writes or QFR workbook modification.
All posts explicitly say PILOT. `chuck_report_pilot_runs` records one claim per report type and business date, preventing ordinary duplicate posts. A failed or ambiguous Slack attempt remains locked for manual inspection rather than retrying blindly.

## Release / rollback

1. Apply `chuck-automation/migrations/chuck-report-pilot-001.sql` to the production CHUCK D1 database.
2. Deploy `chuck-automation` with the three extra crons and preserved existing QFR cron.
3. Verify environment values `CHUCK_REPORT_PILOT_ENABLED=true`, `CHUCK_REPORT_PILOT_CHANNEL_ID=C0BH0D13GQK`.
4. Observe one of each post and compare counts/rows with source Power Automate Slack messages. D1 is still a periodically refreshed QFR snapshot and can differ.
5. To stop, set `CHUCK_REPORT_PILOT_ENABLED=false` without changing Power Automate. Do not remove existing QFR cron. Do not retry ambiguous failures without checking the Slack channel.

Known differences from Power Automate: no OTHER-DATE QBO subsection, attribution depends on current email/owner mappings, and D1 may lag by up to the QFR refresh interval. Preserve pilot labeling.
