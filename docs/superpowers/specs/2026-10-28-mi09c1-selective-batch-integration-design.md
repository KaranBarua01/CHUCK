# MI09C1 Selective Batch Integration Design

## Intent

Integrate and independently verify the supplied Step 9C-1 source draft on top of the reviewed Step 9B CHUCK and LYNX revisions. Step 9C-1 lets an authorized human discover a bounded set of previously admitted workspace sources, select up to five, and advance exactly one selected source by one Step 9B checkpoint per explicit click. The feature must remain disabled unless its dedicated server-side flag is enabled.

## Goals

- Preserve the Step 9B evidence, policy, authorization, quota, idempotency, stale-revision, and lease invariants.
- Add signed/encrypted discovery receipts and an immutable selective-batch command ledger.
- Expose only opaque IDs, revisions, stages, counts, and safe failure categories to LYNX.
- Make concurrent or replayed advance commands safe and keep every processor action human initiated.
- Provide explicit, fail-closed operator reconciliation when a process dies after the batch execution claim but before a Step 9B checkpoint is durably committed.
- Bound request and upstream response bodies while streaming at the LYNX Worker trust boundary.
- Verify the implementation with unit, integration, Miniflare/R2, Chromium, type, build, regression, dry-run, and dependency-security checks where the repositories support them.

## Non-goals and anti-goals

- No scheduled, automatic, queued, or background ingestion.
- No force lease takeover and no automatic re-processing of an ambiguous `executing` item.
- No new Cloudflare Workers, databases, buckets, bindings, paid APIs, or dependencies.
- No deployment, push, merge, GitHub Actions run, production data, secret change, or production flag change.
- No duplicate Step 8/9B processing engines and no 9C-2 connected graph/case processing.
- Reported processing outcomes remain separate from human verification status.

## Constraints

- CHUCK base: `115b583bc0a30f89e54e8a790728d0902360da7a`.
- LYNX base: `fd26365a7fdb8e35d566bedf6e26a8a12edd2fb3`.
- Branch in both isolated worktrees: `codex/mi-09c1-selective-batch-20261028`.
- Maximum discovery page size: 12; maximum admitted selections: 5.
- Maximum processing per advance: one selected source and one Step 9B checkpoint.
- Existing `$5` Cloudflare architecture and Steps 1-9B compatibility are mandatory.
- `MI09C_SELECTIVE_BATCH_ENABLED` is server-side, default-off, and absent from production Wrangler configuration.
- All tests use fictional data.

## Approaches considered

### 1. Accept the package without changes

This is fastest, but it leaves an `executing` batch permanently ambiguous after a narrow crash window and buffers entire HTTP bodies before enforcing size limits. It does not meet the security or operational-readiness requirement.

### 2. Automatically reclaim an ambiguous Step 9B job

This improves apparent availability but is unsafe: Step 9B returns the same lease receipt for an idempotent retry, so two callers could both continue processing. Automatic lease reclamation would weaken the existing single-processor guarantee.

### 3. Integrate with fail-closed reconciliation and bounded streaming (selected)

Adopt the draft's bounded discovery and immutable ledger, then add an explicit reconciliation command. If a command is found `executing` without an active Step 9B lease, the batch becomes `blocked`/`needs_operator`; reconciliation may consume only an already durable Step 9B suffix or leave the item blocked for manual Step 9B processing. LYNX reads bodies incrementally and cancels streams above the cap. This preserves the existing security model at modest implementation cost.

## Architecture

CHUCK remains the system of record. `workspaceChangeDiscovery.js` performs bounded read-only discovery and creates a tamper-evident preview. `workspaceBatchLedger.js` stores signed immutable commands and a CAS-protected head. `workspaceSelectiveBatch.js` coordinates one selected source through one existing Step 9B checkpoint, including pause/resume and explicit reconciliation. `workspaceGateway.js` routes only validated Step 9C-1 operations.

LYNX remains a constrained review surface. `workspace-batch-gateway.ts` enforces Access identity, role, origin, CSRF on mutations, dual CHUCK credentials, feature flags, body limits, safe error mapping, and a strict response projection. The API and panel never accept evidence text or arbitrary workspace identifiers from browser storage.

## Recovery semantics

- A fresh advance claims one item by CAS before calling Step 9B.
- A duplicate advance returns the original receipt or current safe status and never starts a second processor.
- An `executing` item with an active Step 9B lease remains in progress and cannot be reclaimed.
- An `executing` item with no active lease is fenced into `blocked`/`needs_operator`.
- Reconciliation reads the admitted Step 9B job. It may finalize from an already durable suffix; it must not call the processor when the job is still nonterminal.
- A still-nonterminal job requires the existing authorized Step 9B manual action, followed by another explicit reconciliation click.
- Every recovery decision is appended to the signed batch history.

## Verification and delivery

The work is complete only after fresh local results cover focused 9C-1 tests, Step 9B compatibility, CHUCK regressions, all LYNX security tests, TypeScript, production builds, supported Wrangler dry-runs, Miniflare/R2 concurrency/recovery, and Chromium browser behavior. The final delivery includes source commits on isolated branches, a verification report, security findings, hashes, and a separate Step 9C-2 engineering handoff. Nothing is deployed or pushed.
