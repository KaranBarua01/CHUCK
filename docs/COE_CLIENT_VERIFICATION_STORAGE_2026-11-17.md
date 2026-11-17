# CHUCK /coe-client-verification — storage-only v1

## Agreed behaviour
- Only users with an active record in `org_people` and an active account assignment in `account_team_mapping` can open/select their assigned clients. Assignment fields are COE, SDR, APM, PM and explicitly assigned ATL; no broad client dropdown.
- Use the signed Slack slash command `/coe-client-verification`, with Request URL `https://<CHUCK WORKER HOST>/slack/commands`. Create the slash command manually in the **existing CHUCK Slack app**; no new Slack app.
- Upload one Excel workbook (`.xlsx` or `.xls`) up to 15 MB; do not parse, score, or approve contents. The private R2 object is named `ClientName_CV_YYYY-MM-DD.ext`, under a collision-proof UUID path. Stored filename is sanitized to avoid control and path characters.
- Record a unique `CV_<Slack file ID>` in `coecleanerdb.ops_sheet_tracking` with `client_verification_status=NOT_SENT`. Detailed file metadata is in the new `ops_client_verification_files` table. Do not insert into `coe_workbooks` (Cleaner pipeline).
- Post one card in Slack channel `C0BH0CPCF6F`, mentioning all active COE ATLs and COE TLs based on `org_people.team='COE'` and `role IN ('COE_ATL','COE_TL')`. A missing COE ATL is fine; never use SDR ATLs as a fallback.
- Attach the workbook to the notification thread by re-uploading it to Slack. **Slack file retention is independent of R2's 30-day expiry**; an additional Slack deletion policy would be required if all file copies must expire.
- The manager button **Sent to Client** can only be used by an active COE ATL or COE TL, and only in that saved message. Update status to `AWAITING_REPLY`, `client_shared_date` and `client_followup_due_date`. The metadata table records full sent/followup timestamps.
- Followup date: second business day at the same America/Chicago wall-clock time, skipping Saturdays/Sundays; public holidays are not excluded in v1.
- Client replies, objections and revisions are handled manually in the Slack thread. There is **no automatic client approval or prospecting clearance**. No automated status change at the follow-up date.
- Use existing private R2 bucket `coe`, under the existing `Client Verification Workbooks/` folder. A 30-day deletion lifecycle rule applies ONLY to that prefix, preserving other COE storage. D1 records are retained; R2 deletion can take additional time after expiry.

## Deployment prerequisites (NOT executed by this PR)
1. Backup `coecleanerdb` (ID `69a21184-01c2-4ede-9d7c-be1ea7bdd56e`) and apply `chuck-data-engine/migrations/coe-client-verification-001.sql`. The migration creates only a new metadata table and indexes; existing tracking schema stays intact.
2. Confirm the existing `coe` R2 bucket's 30-day lifecycle expiration rule is scoped to the exact `Client Verification Workbooks/` prefix (preserve all other lifecycle rules). The R2 object key is `Client Verification Workbooks/YYYY-MM-DD/<uuid>/ClientName_CV_YYYY-MM-DD.xlsx`, retaining filename semantics without collisions.
3. Deploy Data Engine with the R2 binding `CHUCK_COE_CV_R2` mapped to the existing bucket `coe`. Keep `CHUCK_COE_CV_ENABLED=false` until ready.
4. Register `/coe-client-verification` in the existing Slack app, using the signed command endpoint, and confirm the bot has `files:read`, `files:write`, `chat:write` and the expected channel membership. Existing QBO file_input permissions are a useful starting point.
5. Deploy Automation; enable `CHUCK_COE_CV_ENABLED=true` on **both** Workers only once the database, bucket, Slack command and permissions are present. Preserve existing secret bindings.
6. Pilot one workbook using an actual assigned account. Verify R2 bytes/key, both D1 records, manager mention, thread file, role guard on the Sent button, the time/date, and lifecycle. Verify Slack retries and failure handling separately before wider rollout.
7. Do not merge/deploy automatically without the owner's authorization.

## Security considerations
- Both new Data Engine paths are intended for Cloudflare service-binding access; the Data Engine has `workers_dev=false` and no new public route.
- It revalidates account assignment from D1 and revalidates manager role for the button.
- File input is resolved by Slack file ID through the server-side Slack API, not by trusting user-supplied URLs.
- R2 has no public access; the `coe` bucket's unrelated prefixes retain their own retention settings. Filenames and client names are escaped/sanitized in metadata and rendered Slack text.
- No file contents are ingested into COE Cleaner, the market-intelligence engine or Seamless.

## Known limitations
- The first release uses a Slack static-select, supporting up to 100 assigned accounts per person. Switch to external-select when that threshold is exceeded.
- If Slack posting fails after archive, the D1 archive remains; re-submit the same Slack file ID to retry notification. If posting succeeds but thread upload fails, manually investigate the missing attachment rather than claiming success.
- 30-day lifecycle only governs R2. The thread-attached Slack file persists per Slack's separate retention settings.
- Business day means Monday-Friday; not a public-holiday calendar.
