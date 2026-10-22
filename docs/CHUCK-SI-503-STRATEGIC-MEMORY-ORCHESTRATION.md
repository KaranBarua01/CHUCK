# CHUCK SI-503 — Strategic Memory, Human Review and Manual Orchestration

## Scope and release boundary

Step 6 of 6 of the no-AI Connected + Strategic Intelligence expansion.

SI-503 joins CI-401/402/403 and SI-501/502 through existing Workers and
a private versioned R2 archive. CI success is not live Cloudflare deployment
or verification against an actual Bremer meeting. No new Worker, R2 bucket,
D1 table, database, queue, AI binding or LLM API is needed for this feature.

Existing responsibilities:
- chuck-automation: authenticated operator entrypoint.
- chuck-data-engine: D1/R2 authority, source validation, checkpoint
  persistence, strategy run history and review records.
- chuck-client-intelligence: private no-AI strategy assessment computation.

## New OFF-by-default safety gate

Both Automation and Data Engine wrangler configurations add:

    CHUCK_STRATEGY_PILOT_ENABLED=false

For a manual strategy pilot, the new gate must deliberately be enabled in
BOTH Workers. All existing intelligence ingestion flags remain OFF:

    CHUCK_INTEL_ENABLED=false
    CHUCK_CB_EVIDENCE_ENABLED=false
    CHUCK_INTEL_PROCESS_ENABLED=false

The existing CHUCK_INTEL_ADMIN_TOKEN is required in Automation for all
operator POSTs. The existing CHUCK_INTEL_BRIDGE_TOKEN is required on both
Automation and Data Engine for the service-binding hop. Each must be at
least 32 characters. Never paste secrets in chat, code, commits or logs.

The private Client Intelligence Worker gains only the trusted service route
POST /internal/v1/strategy/assess. It ignores caller-provided rulebooks,
options, identity overrides and any arbitrary data source selection.

## Manual workflow and endpoint contracts

1. Deploy private Client Intelligence, Data Engine and Automation, in that
   order. Do not activate automatic ingestion. Verify bindings and secrets.
2. Use the CI-403 connected-read endpoint to find the graph SHA-256 for an
   explicitly approved, R2-archived Bremer source selection.
3. Enable only the new SI-503 manual pilot flag (on both Worker instances).
4. Send authenticated POST to Automation:

    /internal/intelligence/strategy-start
    {"expectedGraphHash":"<64 lowercase hex>"}

   An idempotent sj_<40 lowercase hex> jobId is returned.
5. POST:

    /internal/intelligence/strategy-advance
    {"jobId":"sj_<40 lowercase hex>"}

   First successful call saves immutable assessment run + job checkpoint;
   status is assessment_saved. It does not publish partial results.
6. POST the same strategy-advance request a second time. It verifies the
   entire current source graph and snapshot, writes an immutable history
   entry, then a latest manifest, and LAST the current pointer. Returns
   published. Further identical POSTs return unchanged.

Additional authenticated operator endpoints:

    /internal/intelligence/strategy-status
    {"jobId":"sj_<40hex>"}

    /internal/intelligence/strategy-read
    {}

    /internal/intelligence/strategy-read
    {"assessmentId":"asm_<40hex>"}

    /internal/intelligence/strategy-history
    {"limit":20}

    /internal/intelligence/strategy-review-read
    {"assessmentId":"asm_<40hex>"}

    /internal/intelligence/strategy-review-record
    {
      "assessmentId":"asm_<40hex>",
      "expectedReportHash":"<64hex>",
      "decision":"request_evidence",
      "reasonCode":"needs_information",
      "note":"Verify the current quantity before follow-up"
    }

Human review decisions: approve_followup, request_evidence, reject_followup.
These authorize or reject an external HUMAN follow-up proposal ONLY.
They do NOT approve any actual order, contract, legal clearance, supplier
qualification, invoice, source fact, automatic Slack message or AI training.
Accepted reason codes: human_verified, needs_information, source_disputed,
not_applicable and other. Operator notes are limited to 500 characters.

Review actor is recorded as authorized_admin_token, since a shared admin
secret cannot prove the identity of an individual human user.

## R2 storage — existing private chuck-intel-archive bucket

intelligence/strategy/v1/bremer/
    jobs/sj_<jobId>/manifest.json
    jobs/sj_<jobId>/assessment.json
    runs/<sha256>.json
    history/sj_<jobId>.json
    manifest.json
    current.json
    reviews/<reportHash>/<assessmentId>/<eventHash>.json

- Jobs pin the approved graph hash, graph job ID, original meeting
  IDs/source hashes/revisions and exact reviewed policy versions.
- Runs are immutable, content-addressed complete strategic assessments,
  including evidence pointers and tri-valued rule results, not Slack text.
- History records completed snapshot versions and previous report hashes.
- Current pointer is written LAST; never exposes an unfinished run.
- Review events are append-only, server-nonced SHA-256 content-digested
  audit objects. Event notes or decisions do NOT rewrite assessments.
- No derived strategic data is written into D1 source rows, Slack or KV.

## Authorization and source lifecycle

Every strategy read/write reuses CI-403's authorized graph loader, which
checks current Bremer D1 rows, source version and hash, full original
archived R2 evidence, graph contract and exact content-addressed hash.
Strategy output also pins the rulebook SHA-256, rulebook version,
priority/template/evaluator versions, and all approved source references.

If a selected meeting is edited: strategy current/manifest/uncommitted jobs
are invalidated immediately, and the next read cannot consider old runs
current. Immutable history and review events remain PRIVATE audit records.
If a different connected graph is promoted, current strategy and unfinished
jobs are also invalidated. A new explicit strategy job is required.

If a meeting is removed/revoked: purge ALL derived Bremer strategy R2
objects (current, jobs, historical runs and review events), in addition
to the already-existing connected graph purge. A source version change
blocks any stale strategy job from finishing.

History listing is restricted to the same current authorized graph/policy.
The operator cannot select arbitrary R2 keys or read outdated graph
snapshots by guessing their content-addressed hashes.

## CPU, size, budget and audit bounds

- No background schedule, queue, general Slack scans or auto-polling.
- At most 50 approved meetings selected in the underlying graph job.
- Strategy request body at most 2.4 MB; R2 report at most 2.4 MB.
- Oversized graphs FAIL CLOSED with a clear bounded-selection requirement.
  Separate approved selections are needed; this is not unbounded streaming.
- R2 history scans capped at 75 objects and 25 returned entries.
- Human-review event ledgers capped at 100 append-only entries per assessment.
- R2 failed write prior to current pointer is retryable with the same
  jobId; existing SHA-pinned runs are reused.
- No additional AI/LLM calls. Reuses existing Cloudflare resources.

These cost controls do not establish that overall CHUCK usage is <=$5.
Check actual Cloudflare usage and define account-level spending alerts or
limits before enabling the manual pilot.

## Testing and release gates

    cd chuck-client-intelligence && npm run check
    cd chuck-data-engine && npm run check:two-worker
    cd chuck-automation && npm run check:two-worker

GitHub CI must pass all four jobs including Wrangler dry-run builds.
SI-503 integration tests cover R2 persist/resume, source/version pinning,
auth, review audit, replay, corruption, graph changes, history restrictions,
deletion, retry after failed writes and no outbound public HTTP.

A real deployment needs a trusted operator-approved Bremer meeting. Verify:
1. Actual original messages archived in private R2 with D1 hashes.
2. CI-403 connected graph current pointer and valid R2 run digest.
3. Strategy start / assessment_saved / published / unchanged lifecycle.
4. Assessment source offsets, claimed qualifiers, identity review and
   safe human next-action wording.
5. Approved follow-up event recorded, never automatically executed.
6. Edit invalidation and meeting deletion purge (only on authorized test
   sources); actual Cloudflare R2 invocation/cost footprint.

If any verification fails, keep ingestion OFF and disable the new pilot
flag. CI completion is not proof that the production pilot succeeded.

## Full six-step result

CI-401 Identity -> CI-402 Knowledge Graph -> CI-403 Connected R2
-> SI-501 Rulebook -> SI-502 Opportunity/Risk/Dependency
-> SI-503 Persistent, human-review-gated Strategic Memory.

This is a deterministic configurable intelligence platform, not a
self-training AI model. Human feedback is preserved as an audit record,
and does not automatically change rules or imply any commercial approval.
