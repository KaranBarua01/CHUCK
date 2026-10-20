# INJ-INT-001 — Circleback -> CHUCK private intelligence D1

## State
- Collector code from PR #29 is merged into `main`; production ingestion remains disabled until Cloudflare activation.
- The owner has approved an `intel_*` namespace inside the existing Domain Engine `chuck-intel-db`; existing Domain Engine tables remain untouched.
- Both feature flags are OFF by default. Nothing is enabled or deployed by merging.
- Source is restricted to Slack channel C0BMTE5G97D, sender U0B4Q20EP71, and parent titles naming Bremer.
- All other client meetings are rejected before storage; raw threads are never persisted.
- Worker separation: chuck-automation detects Slack events and queues identifiers; chuck-data-engine extracts evidence and writes D1.
- Pilot retention currently specified as 90 days; confirm this matches the approved business policy before turning the flag ON.
- No model usage, automated prospect outreach, or public intelligence endpoint.

## Prerequisites: outside GitHub
1. Verify the deployed CHUCK Slack app is installed in #circleback-rec and subscribed to message.channels, including bot messages, message_changed, and message_deleted events.
2. **Slack permission distinction:** keep `SLACK_BOT_TOKEN` and the Slack Events integration on `chuck-automation`; no second Slack app is required. Slack's official `conversations.replies` API documentation states that **public/private channel threads require a user OAuth token** with `channels:history` / `groups:history` respectively; bot tokens may fetch DM/MPIM replies but lack public-channel thread access. The Circleback source is the public `#circleback-rec`, so configure a least-privilege, user-authorized token as secret `CHUCK_INTEL_SLACK_READ_TOKEN` on `chuck-automation` before enabling the collector. This token is a read credential override, not a new connection between Workers. Ref: https://docs.slack.dev/reference/methods/conversations.replies/ . Keep the original bot token and signing secret unchanged. Confirm the user identity is authorized to access this channel. The CHUCK and Circleback bots were confirmed as channel members via the connected Slack tool; membership does not establish reply-read permission.
3. The 30-day backfill now discovers the Slack workspace ID automatically using `auth.test` and the authorized read token. `CHUCK_INTEL_WORKSPACE_ID` is optional; only configure it manually if identity discovery cannot run.
4. **Approved shared D1**: reuse Domain Engine's `chuck-intel-db` (UUID `06d52dc1-a159-4bcc-98c5-12b6900475b1`) for CHUCK intelligence **only** through the `CHUCK_INTEL_DB` binding in `chuck-data-engine/wrangler.jsonc`.
   - Domain Engine still owns `company_commodity_dictionary` and all its existing tables. Do **not** edit, drop, rename, truncate, overwrite, or replace any of its objects.
   - The CHUCK migration adds only `intel_*` tables and `idx_intel_*` indexes. Sharing a database also shares usage limits, storage and restore scope; table prefixes are not separate permissions.
   - **Before migrating**, inspect the Cloudflare D1 database name/UUID and obtain a restorable backup/export, or verify point-in-time recovery.
   - From `chuck-data-engine/`, run the read-only preflight:
     `npx wrangler d1 execute chuck-intel-db --remote --file=./migrations/inj-int-001-shared-db-preflight.sql`
   - The output should include Domain Engine's `company_commodity_dictionary` and show **no existing** `intel_*` or `idx_intel_*` objects. If intelligence-prefix objects exist, STOP and reconcile schemas before any changes.
   - Only after target, backup and preflight are verified, run:
     `npx wrangler d1 execute chuck-intel-db --remote --file=./migrations/inj-int-001-circleback-intelligence.sql`
   - Verify that the original Domain Engine table and row counts still exist, and only expected intelligence objects were added.
   - Never run this migration on `injcoedb` or `coecleanerdb`. Keep both intelligence flags OFF until secrets, Slack access, bindings and D1 are verified.
5. Keep the user-created `CHUCK_INTEL_BRIDGE_TOKEN` (>=32 characters) on `chuck-data-engine`. Configure the **identical value** as a secret on `chuck-automation`. Do not delete or expose it. Set a **different** long `CHUCK_INTEL_ADMIN_TOKEN` only on `chuck-automation` for restricted diagnostics and backfill operations. If the bridge token was not saved, rotate it on BOTH Workers to one newly generated secret; do not attempt to read an encrypted Cloudflare secret.
6. Confirm the restricted internal access policy and Bremer-source usage. The admin backfill kickoff endpoint must never be exposed without its authorization token.
7. Run CI, full two-worker checks, Wrangler dry-runs and Cloudflare configuration review. Inspect the live Worker configuration parity with source before deploying; source snapshots may lag deployed Cloudflare Workers.
8. Enable CHUCK_INTEL_ENABLED=true on both Workers only after above steps. Deploy chuck-data-engine first; then chuck-automation using the existing manual gated Deploy Chuck workflow (target=both, confirmation=DEPLOY) or equivalent approved Wrangler deployment.
9. Confirm Slack API rate limits in your installation. Backfill uses 15 items/page, delayed capture and retry-after handling. Default conservative page delay is 75 seconds.
10. Backfill exactly one rolling 30-day window by issuing an authenticated POST to the deployed automation Worker at /internal/intelligence/backfill with Authorization: Bearer <CHUCK_INTEL_ADMIN_TOKEN>. The handler returns run_id and queues a resumable process. Do NOT send the token in chat or logs.
11. Validate a Bremer prospect introduction and account review, deduplication, a non-Bremer rejection, later reply edits/deletes, D1 versioning and daily retention purging.
12. To pause immediately set the feature flag OFF on both Workers and redeploy. Keep Phase 1 and all operational databases untouched.

### Read-only Worker bridge and D1 schema preflight

Before enabling either Worker, deploy the diagnostic code while keeping both `CHUCK_INTEL_ENABLED=false`:

1. Add the **same** `CHUCK_INTEL_BRIDGE_TOKEN` (32+ characters) as a Cloudflare Secret to **both** Workers. Retain the existing `chuck-data-engine` secret; do not delete it.
2. Add a **different** `CHUCK_INTEL_ADMIN_TOKEN` (32+ characters) as a Cloudflare Secret to `chuck-automation` only. This is an operator token, not a Slack token.
3. From a private operator machine, send an authenticated `POST /internal/intelligence/check-storage` to the deployed automation Worker with header `Authorization: Bearer <CHUCK_INTEL_ADMIN_TOKEN>`. Never put credentials in chats or URLs.
4. A response with `ok=true`, `schemaReady=true`, `retentionConfigured=true`, `ingestionEnabled=false` confirms the private service binding, bridge secret, D1 binding, five intelligence tables and retention configuration, while collection stays disabled.
5. If `BRIDGE_SECRET_REJECTED`, verify the same bridge secret on both Workers; do not change unrelated Slack or Domain Engine secrets.
6. This endpoint does **not** read meeting rows, mutate D1, start backfill or enable ingestion. Unauthorized access returns 403.

### Read-only Slack bot permission diagnostic

After the `CHUCK_INTEL_ADMIN_TOKEN` is configured and the latest automation Worker source is deployed, a restricted endpoint can verify the existing bot's actual scopes **while CHUCK_INTEL_ENABLED remains false**:

- Send an authenticated `POST /internal/intelligence/check-slack` to `chuck-automation` with header `Authorization: Bearer <CHUCK_INTEL_ADMIN_TOKEN>` (do not put tokens in URLs or logs).
- The response reports success/failure of Slack `auth.test`, `conversations.history`, and `conversations.replies`, plus the workspace/user IDs needed for configuration. A bot-token response such as `CIRCLEBACK_SLACK_not_allowed_token_type` is expected for public-channel thread access and indicates a user-read token is needed. It never returns Slack message bodies or credentials.
- If the response says `CIRCLEBACK_SLACK_missing_scope`, review the deployed bot OAuth scopes and Slack plan before considering `CHUCK_INTEL_SLACK_READ_TOKEN` as an alternative.
- The diagnostic runs only after operator authentication; no database writes, Slack writes, queueing or intelligence ingestion are performed.

## D1 tables and release verification
The database contains intel_meetings, intel_source_messages (hashes and source links only), intel_facts (redacted short excerpts), intel_ingest_jobs, and intel_sync_cursors.

Sample read-only health SQL:
SELECT meeting_type, COUNT(*) FROM intel_meetings GROUP BY meeting_type;
SELECT state, COUNT(*) FROM intel_facts GROUP BY state;
SELECT source_id,cursor,last_success_at FROM intel_sync_cursors ORDER BY updated_at DESC LIMIT 5;

The backfill run ID is day-based (circleback-bremer-YYYY-MM-DD). Repeat kickoff on the same day resumes from the last stored cursor. A '__DONE__' cursor indicates all history pages were traversed, not proof that all child capture jobs finished; confirm meeting counts and queue drain separately.

## Failure behavior / scope safeguards
- When disabled, normal Chuck Slack handling is unchanged.
- If intelligence queue, token, Cloudflare service binding or D1 is missing, the new collector fails closed.
- Queue payloads contain message IDs and cursors, never body text.
- Retrieval is always bounded by pagination and fails visibly if pagination stalls.
- Existing intelligence facts are superseded on source changes; parent deletions remove stored facts.
- No public LYNX route or client-facing intelligence display is created.
- No production D1 migration or live backfill has been performed. The shared Domain Engine database is authorized **only for new prefixed intelligence objects**, subject to preflight and backup.

## Pilot review gates
The current extraction is deterministic and intentionally limited. All extracted observations are source-reported and unverified, not approved client capability facts or validated buyer RFQs. Verify against original evidence before any commercial decision or later cross-client routing.

## Additive confirmation system (PR #38)

- Both Workers remain disabled by default (`CHUCK_INTEL_ENABLED=false`). Confirmations have an independent kill switch on automation: `CHUCK_INTEL_CONFIRM_ENABLED=false` unless expressly enabled after a safe live pilot.
- Before deploying the new code to an already migrated intelligence D1, back up the approved `chuck-intel-db` and apply only the additive `chuck-data-engine/migrations/inj-int-002-slack-confirmations.sql` migration to that database. Never apply it to QFR, `injcoedb`, or `coecleanerdb`.
- Client recognition uses the **explicit** `CHUCK_INTEL_CLIENTS_JSON` JSON allowlist. Missing configuration permits only `bremer` (aliases `Bremer`, `Brimer`). Configure the **same** object on both Workers and approve each new client before activation; this does not automatically expand to every operational QFR account.
- Once D1 replies with `created`, `updated` or `unchanged` plus a meeting ID, the automation Worker may post or update a single Slack message in the Circleback thread. Confirmation is disabled for historical backfill to avoid mass Slack notifications.
- In addition to the existing ingestion flag, switch `CHUCK_INTEL_CONFIRM_ENABLED=true` only after verifying live bot access to `chat.postMessage` / `chat.update` and confirmed D1 table readiness. Keep it `false` for diagnostic deployment.
- Database confirmation pointers are keyed by `intel_meetings.id`; retries can discover the existing Slack message timestamp. If Slack posting succeeds but writing its timestamp fails, a retry could still create an extra message: manually reconcile those rare partial failures. Do not assume exactly-once delivery across Slack and D1.
- Verify `POST /internal/intelligence/check-slack` and `POST /internal/intelligence/check-storage` first with admin authentication. Do not paste Slack or bridge tokens into tickets or chats.