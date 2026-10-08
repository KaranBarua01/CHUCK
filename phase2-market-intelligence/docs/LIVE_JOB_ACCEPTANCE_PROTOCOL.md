# Controlled live research-job acceptance — NOT AUTHORIZED YET

**This is a protocol, not a deployment script.** No production database
changes or feature flag changes have been performed by this document.

## Goal

Verify the v0.1.5 API's **planned-only** research-job lifecycle against the
dedicated Phase 2 D1 without starting crawling or inference.

## Preconditions

1. User explicitly approves a temporary, bounded *Phase 2 only* D1 write test.
2. Confirm all three Workers still bind only `chph2-mi-db` and that
   `chph2-mi-collector` and `chph2-mi-analyst` remain inactive.
3. Confirm no Queue consumers, Cron jobs, AI inference routes, or public browser
   workflow is connected to research creation.
4. Confirm the operator token is stored securely, and no token value is
   placed in logs, screenshots, chat, GitHub or PowerShell command history.
5. Set a time-boxed deployment/rollback window; never leave research creation
   enabled after testing.

## Proposed test sequence (requires future authorization)

* Read-only: confirm `/v1/system/db-status` is ready with 8 tables.
* Read-only: note baseline counts for jobs, audits and daily budget in
  the dedicated Phase 2 D1.
* Operator temporarily enables **only**
  `PHASE2_INTEL_ENABLED=true` on `chph2-mi-api`, without modifying the
  other Workers or their enable flags.
* Submit one synthetic market-level question with a unique idempotency key;
  expect 201, state `planned`, no approved source IDs,
  `collectionEnabled=false`, `analysisEnabled=false`.
* Retry the *identical* key and request: expect 200 and same job ID.
* Retry the same key with different content: expect 409 conflict.
* GET the created job, then its evidence list: expect `planned` and [].
* POST cancellation once and then again: expect `cancelled` with no duplicate
  successful-cancellation audit.
* Verify exactly one new research job and the corresponding bounded quota and
  audit records. No documents, evidence, observations or inference created.
* Immediately set `PHASE2_INTEL_ENABLED=false` again and verify the
  authenticated new-job endpoint returns 503 with no extra database rows.

## Stop conditions

Abort and disable the feature immediately if:
* the job queues any remote fetch or Workers AI call;
* evidence/document or analysis rows are unexpectedly written;
* API auth, owner scoping, idempotency or cancellation audits fail;
* any Phase 1 resource is referenced or billed unexpectedly.

**Do not run this protocol automatically.** The new source-only v0.1.6 work
requires no live D1 writes and should be validated in CI first.

## v0.1.7 revision — superseding activation procedure

The user approved the controlled synthetic-job test. To avoid leaving research
creation enabled if a dashboard session or browser is interrupted, this
protocol's **manual switch instructions are superseded** by
`docs/LIVE_ACCEPTANCE_WINDOW.md`.

The new workflow provisions a time-limited, one-job, synthetic-only window,
then restores the default disabled Wrangler configuration. The user runs
`scripts/run-live-acceptance.ps1` during that window using the hidden
operator-token prompt. Do **not** manually edit Worker variables or enable
crawling or Workers AI. This test window has **not been activated** by adding
the workflow to GitHub; activation requires a separate, deliberate commit.
