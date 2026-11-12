# CHUCK QBO recording archive — controlled activation

## Intended channel behavior (new submissions only)
- ATL: QBO card, submitter mention and rating action; **no bot-owned audio copy, recording link or recording prompt**.
- #qbo-approval: one private Slack audio copy directly in the QBO approval-card thread.
- #ops-meetings: one private Slack audio copy in the approved meeting-card thread, **only after approval**.
- Historical Slack audio already posted to ATL or other channels is not deleted by this change.

## Private R2 archive — implemented but OFF
- The existing `chuck-automation` Worker can optionally stream the **original Slack file** to a private R2 bucket. No new Worker, public object URL or R2 API token is required.
- `CHUCK_QBO_R2_ARCHIVE_ENABLED=false` by default. This means **no R2 writes currently happen**.
- The owner created **`chuck-qbo-recordings`**, with **Public Access disabled**, and its folder named **`Recordings/`**. The R2 binding is configured on `chuck-automation` (not on data-engine):

```json
"r2_buckets": [
  { "binding": "CHUCK_QBO_RECORDINGS", "bucket_name": "chuck-qbo-recordings" }
]
```

- The exact prefix is `CHUCK_QBO_R2_PREFIX=Recordings/` (capital **R**, matching the existing UI folder). R2 folders represent key prefixes; no second folder will be created. Storage remains empty until archival is enabled.
- Verify that the bucket is private and has **no public domain or r2.dev exposure**. Never give bot tokens, R2 credentials, or the R2 binding to browser code.
- Binding can be deployed now with `CHUCK_QBO_R2_ARCHIVE_ENABLED=false`: **that is a configuration connection only; no R2 file writes occur**. After A-series Response IDs are in production, separately enable archival with owner approval, run CI, deploy selectively, then submit one small test recording.
- Confirm the R2 key, object size/type, D1 delivery event, approval Slack audio, and approved Ops Slack audio. Verify no audio appears in ATL.
- The R2 key is `Recordings/QBO_<actual Response ID>.<source extension>` (e.g. `Recordings/QBO_A1.wav`). The exact file name follows the **actual database Response ID**; the A1/A2 scheme has **not yet been released**, so current pilot IDs are still `CHQ-...`. Never invent an A-series RID before rollout.
- Files with no source extension are stored as `QBO_<RID>`. Approved extensions: mp3, wav, m4a, mp4, ogg.
- R2 object custom metadata records the canonical submission UUID, Response ID, and original Slack source file ID. A conflicting existing key is rejected, not silently overwritten. The D1 `qbo_intake_events` outbox stores `DELIVERY_R2_RECORDING` with object key, size, etag and status; no production `qbo_records` writes or schema changes occur.
- No file is archived when the SDR only supplies a URL without a Slack file. R2 failures are retried by the existing recording queue; Slack approval delivery remains independent.
- This implementation archives **new events after the feature is enabled**, not a bulk historical backfill. A separate authorized backfill is necessary for past recordings.
- LYNX playback requires an authenticated server-side media endpoint with person/team/client-level authorization and HTTP Range support. It is not part of this change.
- Cloudflare-offline continuity still depends on independent Slack form/list processes and recording export procedures; R2 alone does not provide it.

## Implementation sequence
1. Deploy the ATL-only recording suppression and keep R2 flag OFF.
2. Owner created the private bucket `chuck-qbo-recordings` and `Recordings/` folder (verified from a dashboard screenshot).
3. Bind it in `chuck-automation` as `CHUCK_QBO_RECORDINGS`; verify deployment with the archival flag disabled.
4. Finalize A-series Response ID rollout (do not change source RIDs retroactively).
5. Enable R2 archive using controlled deployment and test one new recording.
6. Separately implement LYNX authenticated playback and approved retention/access controls.
