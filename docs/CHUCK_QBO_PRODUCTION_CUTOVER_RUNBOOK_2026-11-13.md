# CHUCK — Official QBO `qbo_records` Cutover Runbook

This bridge is a guarded transition, **not** a destructive migration and **not** a new official Response ID series. The legacy workbook records and QFR run history remain in `qbo_records` while A-series CHUCK submissions are introduced. All initial writes are limited to the existing test channel and its approved A-series records.

## Source authority

| Source | Where | Identity | Write rules |
|---|---|---|---|
| Historical QFR workbook | `qbo_records` | Original numeric Response ID | Existing QFR refresh upsert, retained during staging |
| CHUCK Slack | `qbo_intake_submissions` + `qbo_intake_events` | A-series Response ID | Approval, rescheduling, identity, outcomes |
| Shared operational D1 | `qbo_records` | Same original A-series ID for Slack | Guarded projection only when approved |
| Test view | `qbo_tracker_test` | Same A-series ID | Remains for staged test parity; eventually can be retired |
| Ops / calendar / OS | Existing operations | Existing QBO reference | No invented OS confirmation or calendar write |

### Official write semantics

- Only approved meetings and autoaccepted NDA/RFQ appear in `qbo_records`.
- The 51-column `INSERT … SELECT … ON CONFLICT(id)` uses the current CHUCK intake, current test projection, reviewer decision audit and SDR mapping. No migration to alter the official table is required.
- `refresh_run_id='CHUCK_SLACK'` means CHUCK owns the row. Old QFR/HISTORICAL rows may never be overwritten by CHUCK. The QFR refresh refuses incoming A-series IDs.
- Identity changes are mirrored only **after ATL/TL approval**. Schedule changes and Ops outcomes propagate in the same D1 transaction as their source update.
- On repeated updates, `os_update`, `invite_accepted`, `event`, `qt_msop` and `slack_update` are preserved for separate authorized OS/PM edits.
- `achievement_date` is the original booked QBO date and is never reset by rescheduling; `week_start` and `month_key` derive from it.
- Show requires both prospect and client present. Independent attendance answers, Ops rating and notes remain in immutable audit events, rather than adding columns or dropping information.
- The original Response ID is never changed and no second QBO achievement is created.

## Strict owner-only sequence

1. Review **all four CI jobs** and the local synthetic SQLite production projection test.
2. Run `/qbo-production STATUS` on the existing private GitHub issue #5. This only reads schema, approved A-series counts and collision counts; no production writes.
3. Confirm live table schema has exactly 51 matching columns, zero legacy-ID collisions and zero missing test rows. Do not continue if the reported `can_backfill` value is false.
4. Before **BACKFILL** or enabling the live write flag, verify D1 recovery/backup and ensure no other migration is running.
5. Run `/qbo-production BACKFILL` on issue #5. This guarded one-shot upsert copies eligible **approved A-series pilot** rows only, checks row counts, and verifies the legacy row count did not change. Retrying is idempotent.
6. Once successful, deploy `CHUCK_QBO_PRODUCTION_WRITE_ENABLED=true` while retaining `CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID=C0CGFMA9E4E`. New pilot approvals and rescheduling/outcome edits then synchronize atomically.
7. Run live Slack E2E: Meeting pending must **not** appear in official D1; ATL approval must appear; a reschedule updates that same row; approved name/email and Ops Show/No Show update without another achievement; NDA/RFQ appear with no ATL review. Verify an existing numeric historical ID is unchanged.
8. Only after auditing all readers and production acceptance tests should `CHUCK_QBO_DB_PRIMARY_ENABLED=true` be deployed **together with** `CHUCK_QFR_SCHEDULED_REFRESH_ENABLED=false`. That switches the deterministic Truth reader and meeting finder to the D1 canonical table without workbook freshness restrictions.
9. After full rollout, remove the pilot channel restriction and retire the workbook as an intake source. Keep historical numeric IDs intact; do not reuse the old numeric series or invent QFR IDs.

## Commands

The only GitHub owner commands accepted by the QBO bootstrap workflow for this cutover are:

- `/qbo-production STATUS` — read-only preflight, safe at any time.
- `/qbo-production BACKFILL` — gated approved A-series upsert; do not run before checking STATUS.

These commands execute a fixed source-controlled SQL projection through a temporary localhost-only Wrangler D1 Worker with access to the existing D1 database. There is **no arbitrary SQL endpoint**, no database token printed, and no customer/prospect data returned in logs.

## Explicit limitations

- Production write and D1-primary cutover flags default to **false** in this PR. Code merge/deploy does not automatically enable them.
- The initial pilot only covers A-series rows originally submitted in the CHUCK QBO test channel. Historical numeric Response IDs require a separate design to permit edits.
- `/ops-meeting-update`'s NONE/unbooked form path is not yet implemented.
- Current Slack setup is still pilot-restricted; all-user rollout is a separate controlled step.
- Slack live E2E and post-backfill database row parity require verification independently from CI.

## Verified 2026-11-13 pilot activation evidence

Owner-only live D1 preflight on the actual `injcoedb` verified exact 51 production column names/order and strict production constraints. The older CTAS-based `qbo_tracker_test` has nullable flags; the projection now normalizes these to zero.

- Successful owner preflight: workflow `43423274486`, one eligible approved A-series record, zero missing mirrors, zero duplicate stage IDs, zero collisions.
- Successful owner backfill: workflow `43423399470`, **one** approved A-series record projected into official `qbo_records`, source-owned count from 0 to 1; **1,972 historical QFR records** retained, no historical QFR writes.
- Activate ONLY `CHUCK_QBO_PRODUCTION_WRITE_ENABLED=true` with `CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID=C0CGFMA9E4E` in the approved `chuck-automation` deployment.
- Leave `CHUCK_QBO_DB_PRIMARY_ENABLED=false` and `CHUCK_QFR_SCHEDULED_REFRESH_ENABLED=true` during staged E2E verification.
- This enables automatic official D1 projection on new **approved pilot** Meeting and NDA/RFQ workflows, approved reschedule identity corrections, schedule edits, and Ops Show/No Show. No OS/calendar invite automation.
- **Not** full rollout: Slack intake still restricts user/channel; all-SDR access, historical numeric ID edits, independent Ops roles, the NONE/unbooked-meeting path, and D1-only Truth reader cutover are pending.

Live end-to-end Slack submission tests and post-deployment read parity still need to be verified. Count-preserving SQL safeguards cannot replace a tested D1 recovery/backup procedure.
