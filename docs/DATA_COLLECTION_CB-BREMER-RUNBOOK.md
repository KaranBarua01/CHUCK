# DATA_COLLECTION_CB — Bremer evidence-first pilot

Status: code proposed on a feature branch only. Collection is OFF by default.

## Approved scope
- Only Circleback source announcements in Slack channel `C0BMTE5G97D`, exact Circleback sender, and titled Bremer/Brimer client meetings.
- Exclude explicit internal/leadership/HR/finance meetings and other-client parents, even if discussed in a reply.
- Keep original parent and every reply, including non-Circleback participants, with source metadata. Do not use human or other-bot replies as verified facts.
- Ninety-day retention **from the Slack parent timestamp**, not the ingestion timestamp.
- No summarization, model calls or automatic recommendations.
- No live collection until operator approval, schema migration, bucket lifecycle and tests.

## Architecture
`chuck-automation` verifies signed Slack events and queues identifiers. With both
`CHUCK_INTEL_ENABLED=true` and `CHUCK_CB_EVIDENCE_ENABLED=true`, the existing
`CIRCLEBACK_CAPTURE` job forwards only the workspace/channel/root timestamp to
`chuck-data-engine`. Data Engine fetches complete paginated thread objects
directly using its already configured `SLACK_BOT_TOKEN`, writes immutable,
content-addressed message versions under:

`chuck-intel-archive/circleback/meetings/messages/{meetingId}/{messageTs}/{contentHash}.json`

Then an atomic D1 batch records source hashes, versions, Slack links, all line
positions and section hints under new `intel_cb_*` tables. Repeated fetches
with the same hashes are idempotent. An edited message becomes a new source
version. Missing messages receive tombstone revisions, while prior content
remains until retention expiration. Message bodies are never forwarded through
Automation or stored in D1. A complete index never depends on keyword matches.

The archival code refuses incomplete pagination, uncertain source identities,
unconfigured storage, expired meetings, or unsupported source volume. It does
not silently cut source text.

## GitHub configuration
- Data Engine R2 binding: `CHUCK_CB_ARCHIVE` -> `chuck-intel-archive`.
- New flag on Data Engine: `CHUCK_CB_EVIDENCE_ENABLED=false`.
- Existing `CHUCK_INTEL_ENABLED=false` remains unchanged on both Workers.
- Existing private bridge token must match on both Workers.
- Existing Data Engine `SLACK_BOT_TOKEN` is used for thread retrieval;
  do not create `CHUCK_INTEL_SLACK_READ_TOKEN`.
- Existing `CHUCK_INTEL_RETENTION_DAYS=90` is enforced for this pilot.

## Checks before deployment
1. Run `npm ci` and `npm run check:two-worker` in **both** Worker directories.
2. Apply `chuck-data-engine/migrations/inj-cb-001-evidence-archive.sql`
   only to `chuck-intel-db`, after verifying a recoverable backup and inspecting
   the target database UUID `06d52dc1-a159-4bcc-98c5-12b6900475b1`.
   Migration only adds `intel_cb_*` and `idx_intel_cb_*`; it must not
   touch Domain Engine tables.
3. Cloudflare R2 bucket must remain **private**. Configure a lifecycle rule
   scoped to prefix `circleback/meetings/messages/` to expire archive objects
   within 90 days after object creation, and review exact retained-data policy.
   **Important:** R2 lifecycle is based on object age; the scheduled D1/R2
   prune uses the meeting's Slack timestamp. Lifecycle is required for orphaned
   objects where R2 PUT succeeds but D1 indexing fails.
4. Deploy both Workers with **both flags OFF**. Do not enable either flag by
   accident during a configuration sync.
5. From a trusted operator machine, send an authenticated POST to
   `/internal/intelligence/check-archive` on Automation, using the
   `CHUCK_INTEL_ADMIN_TOKEN` bearer credential. Expect `ok:true`,
   `archiveBound:true`, `archiveReadable:true`, `schemaReady:true`,
   `pilotRetentionDays:90`, `ingestionEnabled:false` before activation.
   Never paste the credential into chat.
6. Recheck Slack `check-slack`, D1 `check-storage`, R2 `check-archive`,
   a full Bremer thread, non-Bremer exclusion, edit/replay, deletion,
   cleanup, worker queue, and D1 indexes in staging.

## Activation (separate explicit approval)
Only after all tests succeed and the owner approves enabling:
- Set `CHUCK_CB_EVIDENCE_ENABLED=true` on Data Engine.
- Set `CHUCK_INTEL_ENABLED=true` on both Workers.
- Set `CHUCK_CB_EVIDENCE_ENABLED=true` on Automation; unless set, its
  legacy path would still forward truncated bodies to Data Engine.
- Keep `CHUCK_INTEL_CONFIRM_ENABLED=false` to avoid Slack writebacks.
- Verify **both** Workers' currently deployed flags and then conduct a
  controlled single-thread pilot before any broad backfill.

### Operational limitations to review
- Cloudflare D1 statements and Worker CPU limits mean very large or deeply
  nested threads can fail safely rather than be partially indexed. Add
  message-level checkpointing before large-scale history import.
- D1 and R2 cannot participate in one atomic transaction. Replays use stable
  object keys, and lifecycle cleans stray objects after failed transactions.
- The existing older `intel_*` fact collector is not migrated by this PR.
- The old 30-day backfill route is not enabled for archive rollout and must
  not be used as a substitute for the first single-thread check.
- Audit workspace permissions and restrictions before expanding clients.
