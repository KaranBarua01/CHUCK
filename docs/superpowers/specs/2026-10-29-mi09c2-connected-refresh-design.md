# MI09C-2 Connected Refresh Design

## Goal

Add a reviewer-controlled continuation of a completed MI09C-1 batch. The
continuation refreshes the existing deterministic connected graph, records
which workspace cases depend on the refreshed source revisions, and runs a
bounded reassessment of explicitly selected cases through the existing MI08
assessment engine.

This is a local source change only. It does not enable collection, scheduling,
deployment, or any Cloudflare write flag.

## Safety boundary

- A refresh starts only from a signed, current, completed MI09C-1 batch whose
  items are all complete.
- The refresh head pins the batch revision and hash, every selected source
  revision/hash, the prior connected graph (if any), and the MI08 rulebook.
- Every command is actor-scoped, idempotent, revision checked, stored in an
  immutable history object, and committed through a conditional R2 head write.
- Every command re-reads the source batch anchor before work or publication.
- Existing connected processing remains bounded to four source meetings per
  engine shard. Reassessment selection is bounded to two cases.
- No checkpoint advances without an explicit reviewer request. There is no
  polling, timer, retry loop, queue, or scheduled dispatch.
- Source rights, source revisions, case revisions, context, capabilities,
  rulebook, and assessment permissions are rechecked by their existing engines.
- Processing completion never changes human verification. Refresh projections
  retain `verificationStatus: unverified` and `reviewStatus: pending`.

## State machine

The signed refresh ledger uses these forward-only phases:

1. `extraction_committed`
2. `graph_intent`
3. `graph_committed`
4. `invalidation_committed`
5. `case_batch_ready`
6. `case_batch_running`
7. `assessment_committed`
8. `publication_committed`
9. `completed`

The `graph_intent` and `case_batch_running` phases may repeat with a new ledger
revision because the underlying engines expose bounded checkpoints. Errors do
not cause automatic retries or speculative state changes; the last signed
checkpoint remains authoritative and the reviewer must inspect and explicitly
retry or start a new refresh.

## Components

### CHUCK

- `workspaceConnectedRefreshLedger.js` stores signed immutable refresh history,
  an HMAC-protected conditional head, and actor-scoped command receipts.
- `workspaceDependencyInvalidation.js` derives a safe case dependency index
  from signed MI08 assessment pins and current case revisions. It returns only
  case IDs, revision hashes, capability IDs, prior assessment hashes, and
  reason codes; it never copies source text.
- `workspaceCaseReassessment.js` adapts selected case pins to the MI08
  `assessment-start`, `assessment-advance`, and `assessment-read` operations.
- `workspaceConnectedRefresh.js` orchestrates one bounded transition per call
  and revalidates the completed MI09C-1 anchor at every transition.
- `workspaceGateway.js` exposes reviewer-only start, advance, case-selection,
  and status routes behind `MI09C_CONNECTED_ENABLED`. The flag is deliberately
  absent from Wrangler configuration.

### LYNX

- A server-only gateway validates Access identity, CSRF for mutations, exact
  request fields, feature gating, and safe response projections.
- A browser API performs no work on import and persists an in-flight command so
  an ambiguous response can be recovered with the same idempotency key.
- A reviewer panel requires explicit start, advance, selection, and status
  actions and labels processing separately from human verification.

## Failure handling

Stale source, rights revocation, stale batch/case/job revision, changed
capability/context/rulebook, integrity failure, or publication race fails
closed. The orchestrator does not replace the existing engines' error
semantics and never treats an ambiguous call as permission to run a new one.

## Compatibility and cost

The design reuses the existing CHUCK data worker, R2 bucket, D1 source index,
service binding, connected engine, and assessment engine. It adds no Worker,
database, queue, bucket, paid model, or dependency. Existing Steps 1-5, Domain
Engine, SDR Chat, Market Analytics, and MI06-MI09C-1 routes remain unchanged.
