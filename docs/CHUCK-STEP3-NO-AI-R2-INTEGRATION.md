# CHUCK Step 3 - No-AI Intelligence / R2 Integration

Status: Source implementation; production release remains independently gated.

The existing chuck-client-intelligence Worker is referenced by name. New files
provide its private, source-managed entrypoint, but the source currently
deployed on Cloudflare has NOT been verified against GitHub. Do not blindly
overwrite the existing Worker; reconcile its current dashboard/deployed source
first. This PR does not initiate a production deployment.

## Implementation

- Client Worker: chuck-client-intelligence/src/worker.mjs. Private POST
  /internal/v1/intelligence/process. No public worker.dev/route, AI, R2 or D1.
- Data Engine: src/features/intelligence/processedIntelligence.js loads
  archived approved Bremer meetings, hashes the exact R2 source objects,
  invokes Client Worker by service binding, validates JSON and writes R2.
- Data Engine: the bridge-authenticated /pilot-process, /check-processor and
  independently feature-gated processing after /evidence-collect.
- Automation: admin bearer pilot-process forwarding only identifiers/hash.
- No new D1 tables, R2 buckets or Cloudflare Workers.

## Storage

Existing private R2 bucket chuck-intel-archive contains:

  circleback/meetings/messages/{meetingId}/{messageTs}/{contentHash}.json
  intelligence/v1/bremer/{meetingId}/intelligence.json
  intelligence/v1/bremer/{meetingId}/runs/{threadHash}-v{sourceVersion}-rules-{rulesetVersion}.json

Source evidence is never changed by processing. Original source and derived
outputs have separate prefixes; edited evidence creates new versioned runs.
The latest pointer must be checked against current D1 source hash/version
before downstream readers use it. A possible time-of-check-to-time-of-write
race between D1 and R2 makes that reader-side rule essential.

An approved source removal also purges every derived version. No processing
content or full meeting body traverses Cloudflare Queues. The operator route
returns only status, hashes, keys and source-line coverage.

## Evidence and authorization

1. Require existing intel_cb_meetings row with client_id=bremer and
   completeness=complete. Resolve newest non-tombstone message versions from
   existing intel_cb_message_versions. Verify message_count is complete.
2. Fetch each R2 object by exact stored R2 key, checking meeting scope,
   message timestamp, actors, content-addressed path and SHA-256 fingerprint.
3. Recompute complete v2 canonical thread fingerprint and compare with D1.
4. Verify official sender/channel, exclusion of internal meetings and strictly
   first-slot Bremer company header.
5. Pass authorized source to the PRIVATE client Worker service binding. The
   Client Worker accepts no caller-provided allowlist or user-provided options.
6. Validate Step 1 JSON contract and ensure output client, source, revision and
   ruleset match the approved archived source before R2 PUT.
7. Check D1 hash/version again before writing a current-pointer object.
8. Repeated unchanged source/ruleset requests return unchanged.
9. Reject unreadable, missing, corrupt, stale, cross-client and cross-thread
   evidence without producing a new intelligence output.

## Default disabled

Data Engine:
  CHUCK_INTEL_PROCESS_ENABLED=false

Existing global flags stay disabled:
  CHUCK_INTEL_ENABLED=false
  CHUCK_CB_EVIDENCE_ENABLED=false

Manual one-meeting pilot: call existing Automation admin route
POST /internal/intelligence/pilot-preview
with JSON body { "rootTs": "<root timestamp>" }, then call
POST /internal/intelligence/pilot-process with JSON:
{ "rootTs": "<root timestamp>", "expectedHash": "<fresh preview hash>" }.

The operator requests require existing CHUCK_INTEL_ADMIN_TOKEN; Automation
forwards the bridge-authenticated request to Data Engine using its existing
CHUCK_INTEL_BRIDGE_TOKEN. Do NOT put secrets in chat or logs. For pilot-process,
the meeting must ALREADY be archived and both global flags must be OFF.

Automatic derivative processing is independently enabled ONLY when
CHUCK_INTEL_PROCESS_ENABLED=true and normal collection has been separately
enabled. The original archive commits before downstream processing; a failure
leaves original evidence intact and unchanged-source retries are idempotent.
No automatic collection or historical backfill is enabled by this code.

## Deployment order and blockers

1. Confirm the existing named Cloudflare client Worker is not running
   unknown code/features that would be overwritten by this entrypoint.
2. Run GitHub CI (both old Workers + new integration test) and verify Data
   Engine Wrangler dry-run, with no migration.
3. Deploy/reconcile client Worker PRIVATELY first, with workers_dev=false.
4. Deploy Data Engine service binding; then Automation admin pilot route.
5. Check Automation admin POST /internal/intelligence/check-processor (which calls
   private Data Engine /check-processor) response:
   ok=true, engineBound=true, archiveBound=true, databaseBound=true.
6. Use fresh preview source hash to process one approved archived Bremer meeting.
7. Privately inspect R2 derivative JSON for source scope, full line accounting,
   source hash, interpretation, and absence of invented confirmed orders.
8. Verify retry/update/revocation behavior and cost. Keep auto flag OFF until
   explicitly approved. No public R2 object URLs or new D1 tables.

## Limitations

- A rule engine cannot independently understand all unfamiliar or ambiguous
  commercial language. Unknown substantive source lines are retained and
  marked for human review, not silently discarded.
- The current production client is only Bremer. Non-Bremer examples are
  synthetic, test-only fixtures, not permission for cross-client processing.
- Production deployment and a genuine R2/Cloudflare smoke test require
  access to the account; GitHub tests and dry-runs cannot prove a live deploy.
