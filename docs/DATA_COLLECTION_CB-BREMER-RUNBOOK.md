# DATA_COLLECTION_CB — Bremer evidence-first pilot

Status: code proposed on a feature branch only. Collection is OFF by default.

## Approved scope
- Only Circleback source announcements in Slack channel `C0BMTE5G97D`, exact Circleback sender, and titled Bremer/Brimer client meetings.
- Exclude explicit internal/leadership/HR/finance meetings and other-client parents, even if discussed in a reply.
- Keep original parent and every reply, including non-Circleback participants, with source metadata. Do not use human or other-bot replies as verified facts.
- No scheduled expiration of collected Circleback evidence. Historical eligible Bremer meetings remain collectable. Explicit source removal or loss of approved scope still purges records to prevent unauthorized retention.
- No summarization, model calls or automatic recommendations.
- No live collection until operator approval, schema migration, storage access review and tests.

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
remains unless an explicitly authorized source removal / compliance purge is required. Message bodies are never forwarded through
Automation or stored in D1. A complete index never depends on keyword matches.

The archival code refuses incomplete pagination, uncertain source identities,
unconfigured storage or unsupported source volume. Historical meetings are not age-filtered. It does
not silently cut source text.

## GitHub configuration
- Data Engine R2 binding: `CHUCK_CB_ARCHIVE` -> `chuck-intel-archive`.
- New flag on Data Engine: `CHUCK_CB_EVIDENCE_ENABLED=false`.
- Existing `CHUCK_INTEL_ENABLED=false` remains unchanged on both Workers.
- Existing private bridge token must match on both Workers.
- Existing Data Engine `SLACK_BOT_TOKEN` is used for thread retrieval;
  do not create `CHUCK_INTEL_SLACK_READ_TOKEN`.
- The existing `CHUCK_INTEL_RETENTION_DAYS=90` is only a legacy extracted-intelligence setting; it does **not** expire `intel_cb_*` or R2 source evidence.
- `CHUCK_INTEL_AUTO_PRUNE_ENABLED=false` ensures the legacy D1 scheduled prune is opt-in and remains disabled by default.
- The already-applied D1 schema retains `expires_at NOT NULL`; archived meeting rows store `expires_at=0` as a permanent **no automatic expiration** sentinel.

## Checks before deployment
1. Run `npm ci` and `npm run check:two-worker` in **both** Worker directories.
2. Apply `chuck-data-engine/migrations/inj-cb-001-evidence-archive.sql`
   only to `chuck-intel-db`, after verifying a recoverable backup and inspecting
   the target database UUID `06d52dc1-a159-4bcc-98c5-12b6900475b1`.
   Migration only adds `intel_cb_*` and `idx_intel_cb_*`; it must not
   touch Domain Engine tables.
3. Keep Cloudflare R2 bucket **private** and do NOT create any age-based
   expiration rule for `circleback/meetings/messages/` or the entire bucket.
   Existing broader bucket rules must be checked to ensure they do not delete
   this archive. Because R2 PUT can succeed before a D1 transaction fails,
   an administrator must audit unindexed R2 objects separately; do not remove
   evidence automatically based on a blind lifecycle timer.
4. Deploy both Workers with **both flags OFF**. Do not enable either flag by
   accident during a configuration sync.
5. From a trusted operator machine, send an authenticated POST to
   `/internal/intelligence/check-archive` on Automation, using the
   `CHUCK_INTEL_ADMIN_TOKEN` bearer credential. Expect `ok:true`,
   `archiveBound:true`, `archiveReadable:true`, `schemaReady:true`,
   `archiveRetentionPolicy:'manual-no-expiry'`, `ingestionEnabled:false`
   before activation.
   Never paste the credential into chat.
6. Recheck Slack `check-slack`, D1 `check-storage`, R2 `check-archive`,
   a full Bremer thread, non-Bremer exclusion, edit/replay, deletion,
   explicit source-removal safeguards, retention of historical meetings,
   disabled scheduled cleanup, worker queue, and D1 indexes in staging.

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
  object keys. Orphaned R2 objects are intentionally preserved for
  administrative audit instead of being blindly removed on a lifecycle timer.
- The existing older `intel_*` fact collector is not migrated by this PR.
- The old 30-day backfill route is not enabled for archive rollout and must
  not be used as a substitute for the first single-thread check.
- Audit workspace permissions, data processing agreements, privacy erasure requirements, and storage costs before expanding clients. Indefinite retention is a technical default, not an override of legal obligations.


## Isolated operator single-thread pilot (Step 16)

Only use after the existing read-only check-storage and check-archive return
\`ok:true\`, with \`CHUCK_INTEL_ENABLED=false\` and
\`CHUCK_CB_EVIDENCE_ENABLED=false\` on BOTH Workers. A manual single-thread
pilot does **not** activate queue- or Slack-event-based ingestion.

The Automation Worker exposes two admin-token-authenticated POST routes:

1. \`/internal/intelligence/pilot-preview\` — input:
   \`{"rootTs":"<approved Bremer parent Slack timestamp>"}\`. This validates
   the source sender, title and exclusion policy. It reads a COMPLETE thread,
   returns counts, approximate bytes, meeting type and a SHA-256 sourceHash.
   It does **not** write to R2 or D1.
2. \`/internal/intelligence/pilot-collect\` — input:
   \`{"rootTs":"<the exact same timestamp>","expectedHash":"<preview sourceHash>"}\`.
   It independently fetches the full Slack source again and refuses to write
   if its content hash changed. On a matching preview, it archives that one
   allowlisted Bremer thread in private R2 and the additive D1 source indexes.
   It never posts a Slack confirmation, starts a backfill or changes global
   feature flags. A second identical request should return \`status:unchanged\`.

**Required controls:**
- Every POST requires \`Authorization: Bearer <CHUCK_INTEL_ADMIN_TOKEN>\`
  on Automation. The private Data Engine route independently requires the
  existing \`CHUCK_INTEL_BRIDGE_TOKEN\`.
- Workspace ID is derived using the deployed Automation bot's
  \`auth.test\`, not accepted from user input; channel ID is fixed.
- Both Workers reject pilot requests if either global ingestion flag is true.
- Out-of-scope and internal meeting parents cannot be ingested.
- Never paste credentials or source content into chat or GitHub.
- Pilot preview is read-only; pilot collect **is a deliberate private write**.
- Confirm legal/contractual authorization before archiving this client material.

After an authorized one-thread collect, verify:
\`intel_cb_meetings\` contains exactly the expected approved client record,
\`intel_cb_message_versions\` includes each parent and reply,
\`intel_cb_blocks\` points into full R2 source objects, and the R2 objects
exist. Verify no other meeting IDs were created during the test.

Do not switch on global ingestion to perform this test. No automatic R2
lifecycle rule is used, and \`expires_at=0\` means manual-no-expiry
subject to required explicit access-control, erasure and compliance actions.


## Investigating unstable raw Slack source hashes (Step 18A)

If a manual pilot returns \`CIRCLEBACK_PILOT_SOURCE_CHANGED_OR_NOT_PREVIEWED\`
and repeated previews have different SHA-256 fingerprints, DO NOT retry
collection with changing hashes or bypass the hash gate.

An additional read-only, admin-authorized route exists:

\`POST /internal/intelligence/pilot-diagnose\` with JSON input
\`{"rootTs":"<same validated Bremer parent timestamp>"}\`.

This operator route uses the existing admin bearer token and private
Worker bridge. Data Engine retrieves the same approved Slack thread
twice within a single request, then returns:
- \`rawHashesMatch\`, \`firstHash\`, \`secondHash\`, \`firstBytes\`, \`secondBytes\`.
- \`bodyTextMatches\` (message timestamps and text identical).
- \`changedFieldCount\`, \`changedFieldPaths\` (at most 40 paths),
  \`changedFieldPathsTruncated\`, \`comparisonLimitReached\`.
- Only field paths (never raw source values, meeting text, Slack credentials,
  or object contents) are returned.

The diagnostic does NOT write to R2, D1, Slack or the request queue. Global
\`CHUCK_INTEL_ENABLED\` and \`CHUCK_CB_EVIDENCE_ENABLED\` must stay OFF.

**Interpretation:** If \`bodyTextMatches=false\`, investigate genuine source
edits before processing. If it is true and changes are exclusively volatile
metadata, implement a reviewed canonical content fingerprint that removes
ONLY verified response-specific metadata from the digest, while archiving
all original source fields intact. Do not treat \`bodyTextMatches=true\` alone
as sufficient authorization to ignore changes in attachments, blocks or
other substantive source fields. If \`rawHashesMatch=false\` but no field
paths differ, investigate JSON object property-order nondeterminism.

## Stable source fingerprint v2 (Step 19 correction)

Production pilot diagnostic confirmed only two changing paths:
`messages[0].blocks[0].block_id` and `messages[1].blocks[0].block_id`,
with `bodyTextMatches=true` and exactly two messages.

The corrected fingerprint version is `cb-source-v2-stable-block-ids`:
- Hash a deep, recursively key-sorted copy of each Slack message.
- Ignore **only** each direct `blocks[].block_id` while computing a hash.
- Preserve other fields, including `text`, `blocks[].elements`, nested
  blocks, attachments, sender, timestamps, and all other metadata.
- Hash the same canonical data for preview, collection source comparison,
  D1 `thread_hash`, D1 per-message `content_hash`, R2 object keys and
  message version deduplication. Two fetches with only rotating `block_id`
  values count as one unchanged source revision.
- Never mutate raw fetched Slack objects. Store the **entire original raw
  message**, including its actual `block_id`, inside each R2 JSON object.
- Diagnostic `firstHash`/`secondHash` remain **raw-response** hashes; new
  `firstContentHash`, `secondContentHash`, and `contentHashesMatch`
  show normalized source stability without hiding raw changes.
- Do not strip `block_id` from R2, disable equality checks, or exclude
  changes to substantive block/attachment contents.

**Deployment gate:** Run both Worker test suites/CI, deploy both Workers with
global flags still OFF, then re-run `pilot-diagnose`. If
`contentHashesMatch=true`, run a **fresh** pilot-preview. The preview hash
from the old raw-hash implementation is obsolete. Use only that fresh
`sourceHash` in one explicit `pilot-collect` request.

No D1 migration is required. Prior R2 objects (if any) remain unmodified;
one canonical-hash transition may appear as a new source revision for
historically archived messages. Check that all prior objects remain linked.
The current controlled pilot's archive write was rejected before storage.

**Pause collection until this correction is deployed and the normalized
fingerprint proves stable on live Slack.**
