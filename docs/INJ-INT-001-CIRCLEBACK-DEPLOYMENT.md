# INJ-INT-001 — Circleback -> CHUCK private intelligence D1

## State
- Collector code from PR #29 is merged into `main`; production ingestion is still disabled.
- Both feature flags are OFF by default. Nothing is enabled or deployed by merging.
- Source is restricted to Slack channel C0BMTE5G97D, sender U0B4Q20EP71, and parent titles naming Bremer.
- All other client meetings are rejected before storage; raw threads are never persisted.
- Worker separation: chuck-automation detects Slack events and queues identifiers; chuck-data-engine extracts evidence and writes D1.
- Pilot retention currently specified as 90 days; confirm this matches the approved business policy before turning the flag ON.
- No model usage, automated prospect outreach, or public intelligence endpoint.

## Prerequisites: outside GitHub
1. Verify the deployed CHUCK Slack app is installed in #circleback-rec and subscribed to message.channels, including bot messages, message_changed, and message_deleted events.
2. Verify the actual Slack token can read both conversations.history and conversations.replies in this channel. Slack restrictions can require a read-authorized user token for channel threads. Use CHUCK_INTEL_SLACK_READ_TOKEN on chuck-automation when necessary; never commit tokens.
3. Identify Slack workspace/team ID using auth.test. Set CHUCK_INTEL_WORKSPACE_ID in chuck-automation environment.
4. Provision a NEW, dedicated D1 database for the Circleback intelligence collector before deploying or enabling ingestion:
   - Reserved name: `chuck-intelligence-db` (not yet created).
   - `chuck-intel-db` (UUID `06d52dc1-a159-4bcc-98c5-12b6900475b1`) is owned/used by Domain Engine and is strictly out of scope.
   - Do not create intelligence tables, execute migrations, deploy CHUCK bindings, or run manual SQL against Domain Engine's database.
   - After the NEW database is created, add `CHUCK_INTEL_DB` using its NEW database UUID to `chuck-data-engine/wrangler.jsonc`.
   - Only then, with a verified target, run `npx wrangler d1 execute chuck-intelligence-db --remote --file=./migrations/inj-int-001-circleback-intelligence.sql` from `chuck-data-engine/`.
   - Do not enable `CHUCK_INTEL_ENABLED` until the independent database is bound, migrated, and verified. Never use `injcoedb` or `coecleanerdb` for intelligence migrations.
5. Set the SAME long randomly generated CHUCK_INTEL_BRIDGE_TOKEN (>=32 chars) as a secret on BOTH Workers. Set a different long CHUCK_INTEL_ADMIN_TOKEN only on chuck-automation. Provide a read token secret only if needed.
6. Confirm the restricted internal access policy and Bremer-source usage. The admin backfill kickoff endpoint must never be exposed without its authorization token.
7. Run CI, full two-worker checks, Wrangler dry-runs and Cloudflare configuration review. Inspect the live Worker configuration parity with source before deploying; source snapshots may lag deployed Cloudflare Workers.
8. Enable CHUCK_INTEL_ENABLED=true on both Workers only after above steps. Deploy chuck-data-engine first; then chuck-automation using the existing manual gated Deploy Chuck workflow (target=both, confirmation=DEPLOY) or equivalent approved Wrangler deployment.
9. Confirm Slack API rate limits in your installation. Backfill uses 15 items/page, delayed capture and retry-after handling. Default conservative page delay is 75 seconds.
10. Backfill exactly one rolling 30-day window by issuing an authenticated POST to the deployed automation Worker at /internal/intelligence/backfill with Authorization: Bearer <CHUCK_INTEL_ADMIN_TOKEN>. The handler returns run_id and queues a resumable process. Do NOT send the token in chat or logs.
11. Validate a Bremer prospect introduction and account review, deduplication, a non-Bremer rejection, later reply edits/deletes, D1 versioning and daily retention purging.
12. To pause immediately set the feature flag OFF on both Workers and redeploy. Keep Phase 1 and all operational databases untouched.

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
- No production D1 migration or live historical backfill has been performed for this feature. Domain Engine's D1 is excluded.

## Pilot review gates
The current extraction is deterministic and intentionally limited. All extracted observations are source-reported and unverified, not approved client capability facts or validated buyer RFQs. Verify against original evidence before any commercial decision or later cross-client routing.
