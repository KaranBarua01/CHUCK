# MI09C1 Selective Batch Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrate, harden, and locally verify Step 9C-1 selective human-controlled workspace batch refresh across CHUCK and LYNX.

**Architecture:** CHUCK owns bounded discovery, signed immutable batch history, CAS state transitions, and delegation to the existing Step 9B manual refresh engine. LYNX is a default-off, Access-protected review surface with bounded streaming at its Worker boundary and a strict safe projection. Ambiguous processor crashes are fenced into an explicit operator-reconciliation flow rather than retried automatically.

**Tech Stack:** Cloudflare Workers, JavaScript, TypeScript, React, R2/D1-compatible adapters, Miniflare, Node test runner, Vite, Playwright/Chromium, Wrangler.

**Spec:** `docs/superpowers/specs/2026-10-28-mi09c1-selective-batch-integration-design.md`

## Global Constraints

- Start only from CHUCK `115b583bc0a30f89e54e8a790728d0902360da7a` and LYNX `fd26365a7fdb8e35d566bedf6e26a8a12edd2fb3` in isolated worktrees.
- Do not deploy, push, merge, run GitHub Actions, change production data/configuration/secrets/bindings, or enable any write/ingestion flag.
- Add no Worker, database, bucket, paid API, or dependency; preserve the existing `$5` Cloudflare architecture.
- Process at most five admitted sources per batch and exactly one source/Step 9B checkpoint per explicit advance.
- Preserve evidence, immutable audit history, actor authorization, idempotency, stale-revision checks, quota checks, lease fencing, and separate outcome verification status.
- Use fictional test data only; never expose evidence text, secrets, or raw upstream failures to LYNX.

## Review Focus

- A crash between the outer batch claim and Step 9B lease acquisition must become an auditable `needs_operator` state and must never trigger an automatic second processor.
- Chunked request or upstream response bodies that cross the configured cap must be cancelled and rejected before full buffering.
- Concurrent duplicate advances and reconciliations must resolve through CAS/idempotency without consuming multiple checkpoints.
- Preview, batch, source, actor, policy, right, and revision mismatches must fail closed before mutation.
- Status, error, browser-storage, and history projections must not leak source evidence, credentials, upstream bodies, or unauthorized identifiers.

---

### Task 1: Integrate the supplied Step 9C-1 draft

**Files:**
- Create: `chuck-data-engine/src/features/intelligence/workspaceChangeDiscovery.js`
- Create: `chuck-data-engine/src/features/intelligence/workspaceBatchLedger.js`
- Create: `chuck-data-engine/src/features/intelligence/workspaceSelectiveBatch.js`
- Modify: `chuck-data-engine/src/features/intelligence/workspaceGateway.js`
- Create: the five supplied `chuck-data-engine/tests/mi09c-*.mjs`/fixture files
- Create: `../Lynx/src/integrations/market-intelligence/workspace-batch-gateway.ts`
- Create: `../Lynx/src/features/karan/market-analytics/lib/workspace-batch-api.ts`
- Create: `../Lynx/src/features/karan/market-analytics/components/workspace-batch-panel.tsx`
- Modify: `../Lynx/src/integrations/market-intelligence/authorization.ts`
- Modify: `../Lynx/src/worker.ts`
- Modify: `../Lynx/src/features/karan/market-analytics/components/intelligence-hub.tsx`
- Create: the three supplied LYNX 9C-1 test files

**Interfaces:**
- Consumes: Step 9B preview/start/advance/status APIs and the existing CHUCK gateway actor contract.
- Produces: `discoverSelectiveSources`, `verifyBatchPreview`, batch-ledger CRUD/transitions, `startSelectiveBatch`, `advanceSelectiveBatch`, pause/resume/status, `/api/mi-batch`, `WorkspaceBatchApi`, and `WorkspaceBatchPanel`.

- [ ] Verify all 18 source files against the package SHA-256 manifest and compare all modified files to the exact base revisions.
- [ ] Integrate the new files and only the reviewed narrow hunks in modified files.
- [ ] Run the supplied focused CHUCK and LYNX tests; require 25 CHUCK tests and 9 LYNX tests to pass before hardening.
- [ ] Run Step 9B compatibility suites and commit the integrated draft as `feat(mi09c): integrate selective batch draft`.

### Task 2: Add fail-closed operator reconciliation

**Files:**
- Modify: `chuck-data-engine/src/features/intelligence/workspaceSelectiveBatch.js`
- Modify: `chuck-data-engine/src/features/intelligence/workspaceGateway.js`
- Modify: `chuck-data-engine/tests/mi09c-execution.test.mjs`
- Modify: `chuck-data-engine/tests/mi09c-gateway.test.mjs`
- Modify: LYNX gateway/API/panel and their tests from Task 1

**Interfaces:**
- Consumes: `readPrivateBatch`, `transitionBatch`, Step 9B private job/status/lease accessors, and current actor/revision/idempotency contracts.
- Produces: `reconcileSelectiveBatch(env, actor, input, options)` and browser operation `batch-reconcile`.

- [ ] Add failing CHUCK tests proving an abandoned `executing` item is fenced to `blocked`/`needs_operator`, an active lease cannot be reclaimed, a durable Step 9B suffix can be reconciled exactly once, and a nonterminal job stays blocked.
- [ ] Run only the new tests and confirm the expected failures are missing reconciliation/fencing behavior.
- [ ] Implement the minimal CHUCK reconciliation state machine, signed history entries, gateway route, safe error classes, and strict status projection.
- [ ] Run the focused CHUCK tests and require all old and new tests to pass.
- [ ] Add failing LYNX gateway/API/panel tests for explicit reconcile, CSRF/role enforcement, replay handling, and `needs_operator` display.
- [ ] Implement the minimal LYNX reconcile command and UI action; run focused LYNX tests to green.
- [ ] Commit as `fix(mi09c): fence ambiguous batch recovery`.

### Task 3: Bound LYNX streaming bodies

**Files:**
- Modify: `../Lynx/src/integrations/market-intelligence/workspace-batch-gateway.ts`
- Modify: `../Lynx/src/integrations/market-intelligence/workspace-batch-gateway.test.mjs`

**Interfaces:**
- Consumes: the established bounded-reader behavior in `assessment-gateway.ts`.
- Produces: a local `readBoundedBody(responseOrRequest, maxBytes)` helper used for browser requests and CHUCK responses.

- [ ] Add failing tests using multi-chunk streams whose aggregate size exceeds the cap; assert status `413` for requests, safe `502` for upstream responses, and stream cancellation in both cases.
- [ ] Run the focused gateway test and confirm it fails because `.text()` buffers the complete body.
- [ ] Replace `.text()` with byte-counted streaming reads, UTF-8 decode only after the cap check, and cancellation on overflow.
- [ ] Run all LYNX gateway/security tests and require green results.
- [ ] Commit as `fix(mi09c): bound selective batch streams`.

### Task 4: Verify real Miniflare/R2 behavior

**Files:**
- Create: `chuck-data-engine/tests/mi09c-r2-runtime.test.mjs`
- Modify only if the failing runtime test exposes an implementation defect.

**Interfaces:**
- Consumes: real Miniflare R2 bindings plus exported 9C-1 ledger/execution functions.
- Produces: runtime evidence for R2 CAS races, immutable history, replay, crash fencing, and reconciliation.

- [ ] Adapt the Step 9 runtime fixture to create isolated real R2 namespaces and fictional sources/jobs.
- [ ] Add runtime tests for two concurrent advances, command replay, stale revision, crash-before-lease fencing, active-lease refusal, and suffix-only reconciliation.
- [ ] Run the runtime file; diagnose any failure before modifying production code.
- [ ] Apply minimal TDD fixes if needed and rerun focused plus Step 9B runtime tests.
- [ ] Commit as `test(mi09c): verify r2 batch recovery`.

### Task 5: Verify browser behavior and compatibility

**Files:**
- Create: `../Lynx/src/features/karan/market-analytics/tests/mi09c-browser-smoke.mjs` if no existing browser harness can cover the panel.
- Modify only the owning UI/API files when a failing browser test demonstrates a defect.

**Interfaces:**
- Consumes: built LYNX app, mocked same-origin `/api/mi-batch`, and existing Chromium smoke-test utilities.
- Produces: verified discover/select/start/advance/pause/resume/reconcile/status interactions without automatic polling or processing.

- [ ] Add a Chromium test for discover/select/start and exactly one network advance per click, plus a `needs_operator` reconcile flow and safe sessionStorage values.
- [ ] Run the new browser test and confirm the pre-fix behavior if it reveals a defect.
- [ ] Make the smallest UI/API correction and rerun the new and existing Step 6-9 browser tests.
- [ ] Commit as `test(mi09c): cover selective batch browser flow`.

### Task 6: Full local verification and delivery

**Files:**
- Create: `docs/verification/MI09C1_VERIFICATION_REPORT_2026-10-28.md`
- Create outside the repositories: `MI09C1/STEP9C2_EXTERNAL_AI_ENGINEERING_HANDOFF_20261028.md`
- Create outside the repositories: final source/patch package and SHA-256 manifest.

**Interfaces:**
- Consumes: the final CHUCK and LYNX branch heads and every supported local verification command.
- Produces: reproducible test evidence, security findings, remaining blockers, readiness assessment, and precise 9C-2 instructions pinned to the final 9C-1 interfaces.

- [ ] Run CHUCK automation regression, data-engine regression/two-worker checks, client-intelligence checks, focused 9B/9C tests, syntax/import checks, and dependency audit.
- [ ] Run every LYNX `.test.mjs`, TypeScript checks, production build, dependency audit, and all available Chromium suites.
- [ ] Run supported Wrangler deploy/version-upload dry-runs for existing Workers only; confirm no deployment and no binding/flag modification.
- [ ] Confirm `MI09C_SELECTIVE_BATCH_ENABLED` is absent from production Wrangler configuration and git diffs contain no secrets/private data.
- [ ] Perform fresh whole-branch review; fix every Critical/Important finding through a failing test and rerun affected/full suites.
- [ ] Write the verification report with exact commands, counts, failures, security findings, hashes, and production-readiness assessment.
- [ ] Write the Step 9C-2 handoff for connected graph/invalidation/case reassessment while explicitly excluding automation/scheduling (9C-3/9D).
- [ ] Commit documentation, package source-only artifacts, and record both branch heads without push, merge, or deployment.
