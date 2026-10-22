# CHUCK CI-403 — Historical Connected Intelligence and R2 Persistence

Status: IMPLEMENTED IN SOURCE / MANUAL PILOT ONLY.
Step 3 of SIX-step Connected and Strategic Intelligence plan; not CHMI-P3.

## Architecture
Existing Cloudflare Workers:
* chuck-automation: bearer-authenticated operator routing.
* chuck-data-engine: authorized D1/R2 reads, job checkpoints, writes and reads.
* chuck-client-intelligence: private, no-AI graph builder and shard merger.

No new bucket, database, tables, queues or Workers. Sources are the existing
Bremer Circleback R2 archive plus authorized D1 source index. No LLM.

## Operator manual pilot
Use POST on existing Automation Worker, with Authorization: Bearer
<CHUCK_INTEL_ADMIN_TOKEN> (never send credentials in chat).
Only selected, previously archived Bremer meeting IDs and exact current
64-hex source hashes are accepted.

1. POST /internal/intelligence/connected-start
   Body: {"sources":[{"meetingId":"cb_<40hex>","expectedHash":"<64hex>"}]}
   Save the returned cg_<40hex> jobId.
2. POST /internal/intelligence/connected-advance
   Body: {"jobId":"cg_<40hex>"}
   Repeat until status published/unchanged.
3. POST /internal/intelligence/connected-status
   Body: {"jobId":"cg_<40hex>"} (optional).
4. POST /internal/intelligence/connected-read
   Body: {} for safe current metadata, or {"entityId":"cid_<40hex>"} for
   evidence-linked entity relations (a provisional pid_ ID is also accepted).

Graph start/advance require BOTH global ingestion flags OFF.
The Data Engine service bridge also requires CHUCK_INTEL_BRIDGE_TOKEN.

## Private Client Worker routes
POST /internal/v1/connected/graph: validated Layer 2 documents (4 max per job shard).
POST /internal/v1/connected/merge: 2 validated source-disjoint graph shards.
Neither accepts arbitrary identity registries or invokes AI.

## R2 keys in chuck-intel-archive
intelligence/connected/v1/bremer/jobs/{jobId}/manifest.json
intelligence/connected/v1/bremer/jobs/{jobId}/parts/{index}.json
intelligence/connected/v1/bremer/jobs/{jobId}/fold/{index}.json
intelligence/connected/v1/bremer/runs/{sha256}.json
intelligence/connected/v1/bremer/manifest.json
intelligence/connected/v1/bremer/current.json

Jobs store only IDs/hashes/revisions, never entire raw conversations.
Immutable run files are content-addressed. Current pointer is written LAST.
A repeated job is idempotent; one advance request processes one shard,
one fold, or final pointer promotion.

## Source authority and safeguards
* D1 intel_cb_meetings and its message version index are authoritative.
* For each shard, Data Engine rereads and validates archived Slack objects:
  first-slot Bremer, allowlisted bot/channel, exact message and thread hashes,
  full source completeness, current D1 source hash and source version.
* Detailed intelligence is processed/reused only for explicitly approved
  archived sources, with the existing private Worker and strict v1 contract.
* Every source R2 unit hash, line and offset remains traceable in the graph.
* Graph input/output, content hash, client, and entire source manifest are
  validated on writes and private reads. Missing, stale or corrupt graphs fail.
* Unreviewed companies never auto-merge, including across separate shards.
* Cross-shard quantitative discrepancies are pending review, not factual claims.
* Supplier capabilities/limitations remain product-specific; no inferred PO.
* Edited meetings invalidate current pointers and unfinished jobs while keeping
  historical immutable runs for audit. Revocation/deletion purges the ENTIRE
  Bremer graph prefix including runs and checkpoints. The final read also
  verifies D1 source authorization to prevent serving stale pointers.
* Worker/R2 races may leave orphaned immutable runs; no stale pointer is trusted.

## Batching scope and limitations
Max 50 selected approved meetings per job, shard size 4. Private Worker body
limit is enforced. A job too large for a final merge must be split into smaller
approved selections; this is not an unbounded graph data platform. No live
automatic graph triggers are created in CI-403, and old global feature flags
remain OFF. Richer search, reconciliation automation and strategic rules are
later milestones.

## Verification / deployment
- cd chuck-client-intelligence && npm run check
- cd chuck-data-engine && npm run check:two-worker
- cd chuck-automation && npm run check:two-worker
- GitHub CI must pass, including all three Worker dry-runs.
- If deploying: Client Worker privately, then Data Engine, then Automation.
- Manually run a real approved Bremer meeting pilot and verify R2 and revocation.
- Do not claim live success without pilot evidence or enable automatic ingestion.

Next milestone SI-501: configurable deterministic Strategic Rulebook.
