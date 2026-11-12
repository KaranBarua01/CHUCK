# CHUCK QBO recording archive — controlled activation

## Intended channel behavior (new submissions only)
- ATL: QBO card, submitter mention and rating action; **no bot-owned audio copy, recording link or recording prompt**.
- #qbo-approval: one private Slack audio copy directly in the QBO approval-card thread.
- #ops-meetings: one private Slack audio copy in the approved meeting-card thread, **only after approval**.
- Historical Slack audio already posted to ATL or other channels is not deleted by this change.

## Private R2 archive — A-series release
- The existing `chuck-automation` Worker can optionally stream the **original Slack file** to a private R2 bucket. No new Worker, public object URL or R2 API token is required.
- The A-series release configures `CHUCK_QBO_R2_ARCHIVE_ENABLED=true`. **Do not deploy until the protected owner-only `/qbo-rid MIGRATE` action has succeeded** and confirmed `sequence_ready=true`.
- The owner created **`chuck-qbo-recordings`**, with **Public Access disabled**, and its folder named **`Recordings/`**. The R2 binding is configured on `chuck-automation` (not on data-engine):

```json
"r2_buckets": [
  { "binding": "CHUCK_QBO_RECORDINGS", "bucket_name": "chuck-qbo-recordings" }
]
```

- The exact prefix is `CHUCK_QBO_R2_PREFIX=Recordings/` (capital **R**, matching the existing UI folder). R2 folders represent key prefixes; no second folder will be created. Storage remains empty until archival is enabled.
- Verify that the bucket is private and has **no public domain or r2.dev exposure**. Never give bot tokens, R2 credentials, or the R2 binding to browser code.
- The R2 binding was deployed earlier with the flag off. After migration, deploy the new `chuck-automation` build with archival enabled. The pipeline archives the original authorized Slack upload once into R2 while keeping the approval and post-approval Ops Slack copies. Archives are limited to new A-series submissions; old CHQ records remain readable but are not silently backfilled.
- Confirm the R2 key, object size/type, D1 delivery event, approval Slack audio, and approved Ops Slack audio. Verify no audio appears in ATL.
- The R2 key is `Recordings/QBO_<actual Response ID>.<source extension>` (e.g. `Recordings/QBO_A1.wav`). The file name follows the **stored A-series Response ID**, allocated transactionally for each new Meeting/NDA/RFQ intake. Existing `CHQ-...` records remain unchanged; they are not reissued as A-series IDs.
- Files with no source extension are stored as `QBO_<RID>`. Approved extensions: mp3, wav, m4a, mp4, ogg.
- R2 object custom metadata records the canonical submission UUID, Response ID, and original Slack source file ID. A conflicting existing key is rejected, not silently overwritten. The D1 `qbo_intake_events` outbox stores `DELIVERY_R2_RECORDING` with object key, size, etag and status; no production `qbo_records` writes or schema changes occur.
- No file is archived when the SDR only supplies a URL without a Slack file. R2 failures are retried by the existing recording queue; Slack approval delivery remains independent.
- This implementation archives **new events after the feature is enabled**, not a bulk historical backfill. A separate authorized backfill is necessary for past recordings.
- LYNX playback requires an authenticated server-side media endpoint with person/team/client-level authorization and HTTP Range support. It is not part of this change.
- Cloudflare-offline continuity still depends on independent Slack form/list processes and recording export procedures; R2 alone does not provide it.

## Controlled A-series and R2 activation order
1. The private owner-created `chuck-qbo-recordings` bucket and case-sensitive `Recordings/` prefix are already bound on `chuck-automation`.
2. Run `/qbo-rid STATUS` as an exact owner-only comment on CHUCK GitHub control issue #5. It performs read-only D1 inspection.
3. Run `/qbo-rid MIGRATE` after PR CI succeeds and is merged; verify `sequence_ready=true`, `next_number`, and `production_qfr_writes=0`. The protected localhost-only D1 tool creates `qbo_rid_sequence` if necessary and seeds above any existing A-series IDs in intake or legacy QFR.
4. Only after successful migration, deploy `chuck-automation` from main. The release turns `CHUCK_QBO_R2_ARCHIVE_ENABLED` on; no separate Worker, public bucket, new token, or QFR schema change is required.
5. In the authorized test channel, submit a Meeting QBO with a small WAV/M4A. Confirm A-series RID, approval-thread audio, no ATL audio, `Recordings/QBO_<RID>.<ext>` in R2, and D1 delivery event `DELIVERY_R2_RECORDING` = SENT. Approve, verify Ops-thread audio.
6. Separately implement LYNX authenticated playback, retention, and access policy. Do not present R2 keys as public URLs.

**Failure mode:** If migration fails, do not deploy this build. The existing Worker and its Slack recording flow remain active. Failed R2 writes are queued for retry and never authorize an overwrite of a different recording.
