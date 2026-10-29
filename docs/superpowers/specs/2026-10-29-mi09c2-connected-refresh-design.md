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
- Every checkpoint advances only after an explicit reviewer command. The
  optional 9C-3 queue path carries that approved command; it does not select
  additional work or advance a second checkpoint.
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
- `workspaceConnectedDispatch.js` stores signed dispatch tickets and an
  actor-scoped refresh index in the existing private R2 bucket. Queue messages
  contain only the opaque dispatch ID; the existing Automation consumer relays
  that reference to the existing Data Engine service binding.

### LYNX

- A server-only gateway validates Access identity, CSRF for mutations, exact
  request fields, feature gating, and safe response projections.
- A browser API performs no work on import and persists an in-flight command so
  an ambiguous response can be recovered with the same idempotency key.
- A reviewer panel requires explicit start, advance, selection, and status
  actions, with optional dispatch/pause/resume/reconcile controls, and labels
  processing separately from human verification.

## Failure handling

Stale source, rights revocation, stale batch/case/job revision, changed
capability/context/rulebook, integrity failure, or publication race fails
closed. The orchestrator does not replace the existing engines' error
semantics and never treats an ambiguous call as permission to run a new one.

## 9C-3 Controlled dispatch

The dispatch path queues exactly one reviewer-approved refresh command with its
original refresh revision and idempotency key. Automation relays only the
opaque reference. Data Engine remains authoritative for rights, source and
case revisions, leases, MI08 processing, and publication.

- A dispatch makes at most four execution attempts total. Transient retries
  use 1-2 minute, 5-10 minute, then 30-60 minute backoff ranges with
  deterministic jitter from the dispatch ID. A larger upstream retry-after is
  honored up to 60 minutes. Exhausted retries are quarantined. Non-transient
  safety or integrity failures are quarantined immediately.
- Reviewers can pause queued/retry-wait work, explicitly resume it, or
  reconcile an ambiguous result against the durable connected-refresh command
  receipt. A missing signed dispatch record is reported as an unknown outcome,
  not as success.
- A separate scheduled retry scan may enqueue one due retry per invocation.
  It does not create approvals or advance refreshes itself.
- `MI09C_QUEUE_DISPATCH_ENABLED` gates dispatch creation and controls;
  `MI_SCHEDULED_DISPATCH_ENABLED` independently gates scheduled retry scans.
  Both are absent from delivered Wrangler configuration. Existing connected
  refresh and write/assessment gates remain required.
- Rollback is to leave both new gates unset/false and use the explicit
  checkpoint action or operator recovery path; do not remove or rewrite signed
  R2 records or queue messages during rollback.

Implementation status: local source and test changes only. No deployment,
GitHub push/merge, production change, or activation has occurred. The new
queue and scheduled gates remain disabled in delivered configuration.

## Compatibility and cost

The design reuses the existing CHUCK data worker, R2 bucket, D1 source index,
service binding, connected engine, and assessment engine. It adds no Worker,
database, bucket, paid model, or dependency. It uses the existing Automation
queue rather than introducing a new queue. Existing Steps 1-5, Domain Engine,
SDR Chat, Market Analytics, and MI06-MI09C-1 routes remain unchanged.
