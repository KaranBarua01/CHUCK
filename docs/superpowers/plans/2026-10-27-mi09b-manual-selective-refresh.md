# MI09B Manual Selective Refresh Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add a disabled-by-default, reviewer-controlled workflow that previews and deterministically extracts one exact archived Bremer source revision with signed approval, bounded admission, recoverable checkpoints, and sanitized LYNX controls.

**Architecture:** Keep Step 9A job/quota/lease schemas unchanged. CHUCK Data Engine adds a separate signed manual execution ledger and orchestration service that composes the existing admission/checkpoint/lease APIs with the existing deterministic extractor. LYNX adds an independently gated Access-protected gateway and an explicit operator panel. No queue, scheduler, collector, external fetch, graph publication, or case reassessment is connected.

**Tech Stack:** Cloudflare Workers ES modules, R2 conditional writes, D1 reads, Web Crypto HMAC/SHA-256, Node test runner, TypeScript, React, Vite, Wrangler, Playwright with local Chrome.

**Spec:** `docs/superpowers/specs/2026-10-27-mi09b-manual-selective-refresh-design.md`

---

## Global constraints

- Work only in `MI09B/Chuck` and `MI09B/Lynx` on `codex/mi-09b-manual-refresh-20261027`.
- Preserve all user changes and Steps 1–9A behavior.
- Keep `MI_WORKSPACE_REFRESH_ENABLED` absent from Wrangler configuration and keep existing production/write/ingestion flags disabled.
- Add no dependency, Worker, queue, cron, database, bucket, binding, secret, paid API, or external network integration.
- Never accept browser actor/role/policy/request IDs, raw evidence, R2 keys, URLs, SQL, tokens, or approval claims.
- Use fictional opaque data in tests.
- Write a failing behavioral test before each production-code slice.
- Commit completed tasks locally. Do not push, merge, deploy, modify production state, or run GitHub Actions.

## Shared interfaces

- Task 1 produces a server-owned processor descriptor and safe output projection used by Tasks 3–5.
- Task 2 produces verified Step 9A read helpers for admission recovery, quota, job context, and lease metadata used by Tasks 3–5.
- Task 3 produces the signed manual ledger used by Tasks 4–5.
- Task 4 produces preview/start service operations consumed by the CHUCK gateway in Task 6.
- Task 5 produces advance/pause/resume/status service operations consumed by the CHUCK gateway in Task 6.
- Task 6 fixes the exact CHUCK HTTP contract consumed by the LYNX gateway in Task 7.
- Task 7 fixes the strict browser contract consumed by the client/panel in Task 8.

### Task 1: Processor descriptor and safe receipt projection

**Files:**
- Modify: `chuck-data-engine/src/features/intelligence/processedIntelligence.js`
- Create: `chuck-data-engine/tests/mi09b-processor-contract.test.mjs`

**Steps:**

1. Add tests that require one frozen descriptor with strict parser/extractor and rulebook versions, and one strict processor-receipt projector that rejects extras/mismatched source pins and excludes `processedKey`/`runKey`.
2. Run `node --test tests/mi09b-processor-contract.test.mjs`.
   **Expected:** FAIL because the descriptor/projector exports do not exist.
3. Add the minimal immutable exports and projection validation without changing existing processor responses or storage behavior.
4. Run the focused test and `node --test tests/ci-3-processed-intelligence.test.mjs`.
   **Expected:** PASS, with existing deterministic extraction behavior unchanged.
5. Commit locally as `feat(mi09): expose processor contract for manual refresh`.

### Task 2: Verified Step 9A inspection helpers

**Files:**
- Modify: `chuck-data-engine/src/features/intelligence/workspaceCheckpoints.js`
- Create: `chuck-data-engine/tests/mi09b-inspection.test.mjs`

**Steps:**

1. Add tests for verified matching admission claim/receipt recovery, side-effect-free quota preview, fully verified job execution context, sanitized lease status, missing-head zero state, corrupt signatures/history, scope/grant enforcement, and proof that no `put`/`delete` occurs.
2. Run `node --test tests/mi09b-inspection.test.mjs`.
   **Expected:** FAIL because inspection exports do not exist.
3. Add narrow authorized exports which reuse the existing private verifiers and return immutable safe projections only. Admission lookup distinguishes `none`, `claimed`, and `admitted` without mutating storage.
4. Run the focused test plus existing `mi09-admission`, `mi09-checkpoint`, and `mi09-r2-runtime` tests.
   **Expected:** PASS with unchanged Step 9A schemas.
5. Commit locally as `feat(mi09): add verified workspace inspection`.

### Task 3: Signed manual execution ledger

**Files:**
- Create: `chuck-data-engine/src/features/intelligence/workspaceManualLedger.js`
- Create: `chuck-data-engine/tests/mi09b-manual-ledger.test.mjs`

**Steps:**

1. Add tests for strict create/read/transition APIs, HMAC-signed CAS heads, immutable full history, actor-bound idempotency, stale revisions, exact phase transitions, Step 9A checkpoint correspondence, bounded attempts/usage, safe output projection, full-chain tampering, and transition-suffix replay.
2. Run `node --test tests/mi09b-manual-ledger.test.mjs`.
   **Expected:** FAIL because the module does not exist.
3. Implement the smallest separate ledger under `workspace/v1/operations/{jobId}/manual/` without changing Step 9A records.
4. Run the focused test and existing checkpoint tests.
   **Expected:** PASS; no raw/source body or storage keys occur in ledger objects.
5. Commit locally as `feat(mi09): add signed manual refresh ledger`.

### Task 4: Preview approval and idempotent start

**Files:**
- Create: `chuck-data-engine/src/features/intelligence/workspaceManualRefresh.js`
- Create: `chuck-data-engine/tests/mi09b-preview-start.test.mjs`

**Steps:**

1. Add tests for exact archived-source resolution, read-only preview, signed ten-minute actor-bound preview receipts, direct-start refusal, forgery/cross-actor/expiry rejection when no claim exists, first-time post-midnight stale rejection, stale source/quota/policy rejection, independent extraction gate, either collection flag being on, server-derived versions/request IDs, duplicate start charging once, crash-after-admission recovery, duplicate retry after another allocation, pre-existing admission/claim UTC-rollover recovery with the original audit time, concurrent final-slot behavior, and no queue/Slack/public fetch calls.
2. Run `node --test tests/mi09b-preview-start.test.mjs`.
   **Expected:** FAIL because preview/start operations do not exist.
3. Implement preview and start by composing the Task 1–3 APIs with `assembleArchivedBremerInput`, Step 9A admission, and job creation. Use dependency injection only at the internal service boundary needed for deterministic tests; HTTP callers cannot inject dependencies.
4. Run focused tests plus existing MI09 admission and processed-intelligence tests.
   **Expected:** PASS; preview has zero writes and start accepts only its exact signed receipt.
5. Commit locally as `feat(mi09): add preview-approved manual refresh start`.

### Task 5: Advance, failure suffixes, pause/resume, and status

**Files:**
- Modify: `chuck-data-engine/src/features/intelligence/workspaceManualRefresh.js`
- Create: `chuck-data-engine/tests/mi09b-manual-execution.test.mjs`

**Steps:**

1. Add tests for exact revision checks, single-job lease, deterministic subcommand replay, running/output-committed/success ordering, post-processor source verification, strict receipt projection, duplicate processor-run reuse, owner pause, resume, transient pause, stale/permanent failure, four-attempt quarantine, active-lease refusal, release failure visibility, complete success/failure suffix crash recovery, and refusal to force-reclaim an orphan lease.
2. Run `node --test tests/mi09b-manual-execution.test.mjs`.
   **Expected:** FAIL because execution operations do not exist.
3. Implement advance/pause/resume/status using Task 2 inspection, Step 9A checkpoint/lease APIs, the Task 3 ledger, and the existing processor. Persist transition intent before dual-ledger suffixes; never record terminal success while a lease is active.
4. Run Task 4–5 focused tests, all MI09 tests, and the processed-intelligence regression.
   **Expected:** PASS; status contains no raw content, actor identity, or storage key.
5. Commit locally as `feat(mi09): execute bounded manual source refresh`.

### Task 6: Exact CHUCK workspace routes

**Files:**
- Modify: `chuck-data-engine/src/features/intelligence/workspaceGateway.js`
- Create: `chuck-data-engine/tests/mi09b-gateway.test.mjs`

**Steps:**

1. Add tests for only the five exact refresh operations plus status, distinct write token, reviewer-only role, server-derived grants, JSON/content limits, unknown fields/routes, safe conflict/stale/disabled/unavailable mapping, backend-extra stripping, collection-off enforcement, and legacy case/job-status regressions.
2. Run `node --test tests/mi09b-gateway.test.mjs`.
   **Expected:** FAIL because the routes do not exist.
3. Wire the narrow handlers to the Step 9B service. Do not expose admin routes, arbitrary forwarding, raw errors, or public paths.
4. Run the focused test, existing MI09 gateway tests, and `npm run check:two-worker`.
   **Expected:** PASS.
5. Commit locally as `feat(mi09): expose manual refresh workspace commands`.

### Task 7: Independently gated LYNX gateway and projections

**Files:**
- Modify: `Lynx/src/integrations/market-intelligence/authorization.ts`
- Create: `Lynx/src/integrations/market-intelligence/workspace-refresh-gateway.ts`
- Create: `Lynx/src/integrations/market-intelligence/workspace-refresh-gateway.test.mjs`
- Modify: `Lynx/src/worker.ts`

**Steps:**

1. Add tests for `MI_WORKSPACE_REFRESH_ENABLED` default-off zero-call behavior, exact `/api/mi-refresh/*` routes, signed Access reviewer requirement, writer/reader refusal, write-flag and CSRF requirements for mutations, credential separation, same-origin checks, request bounds/allowlists, server identity forwarding only, strict nested response projection, and honest disabled/unauthorized/stale/unavailable results.
2. Run `node --test src/integrations/market-intelligence/workspace-refresh-gateway.test.mjs`.
   **Expected:** FAIL because the gateway does not exist.
3. Implement the gateway and exact worker dispatch. Do not modify Wrangler configuration.
4. Run the focused test, all LYNX `*.test.mjs`, and `npm run typecheck`.
   **Expected:** PASS.
5. Commit locally in LYNX as `feat(mi09): add secure manual refresh gateway`.

### Task 8: Explicit LYNX operator client and panel

**Files:**
- Create: `Lynx/src/features/karan/market-analytics/lib/workspace-refresh-api.ts`
- Create: `Lynx/src/features/karan/market-analytics/lib/workspace-refresh-api.test.mjs`
- Create: `Lynx/src/features/karan/market-analytics/components/workspace-refresh-panel.tsx`
- Modify: `Lynx/src/features/karan/market-analytics/components/intelligence-hub.tsx`
- Create: `Lynx/src/features/karan/market-analytics/tests/mi09b-browser-smoke.mjs`

**Steps:**

1. Add API tests for strict input/status validation, preview-first start, CSRF only for mutations, exact pending-key replay in same-origin session storage, timeout/abort behavior, and clearing loaded data on stale/unauthorized/unavailable results.
2. Add a Chromium test proving zero calls on page load, exact preview before start, explicit advance/pause/resume, safe UTC/local display, no raw rendering, and no calls into queue/collection/external APIs.
3. Run the API and browser tests.
   **Expected:** FAIL because the client/panel do not exist.
4. Implement the compact operator panel under Evidence & Review. Never preload, poll, auto-start, or auto-retry.
5. Run focused tests, all LYNX tests, `npm run typecheck`, and `npm run build`.
   **Expected:** PASS; the existing bundle-size advisory may remain but no new dependency is added.
6. Commit locally in LYNX as `feat(mi09): add manual refresh operator controls`.

### Task 9: Documentation, security review, and full local verification

**Files:**
- Create: `docs/CHUCK-LYNX-MI09B-MANUAL-REFRESH.md`
- Update: `docs/MI09-FLAG-MATRIX-ROLLBACK.md`
- Create outside repositories: `MI09B/VERIFICATION_REPORT.md`
- Create outside repositories: `MI09B/CHUCK_LYNX_MI09B_LOCAL_COMPLETE_NOT_DEPLOYED_20261027.zip`
- Create outside repositories: `MI09B/PACKAGE_SHA256_20261027.json`

**Steps:**

1. Document routes, schemas, signed preview, execution ordering, error classification, orphan-lease limitation, independent gates, rollback, monitoring, and explicit non-goals.
2. Prove configuration/package/binding/queue/schedule/database diffs remain absent or disabled.
3. Run fresh CHUCK Automation, Data Engine, and Client Intelligence regressions; all focused MI09B tests; all LYNX tests; TypeScript; production build; four Wrangler dry-runs; production dependency audits; and every available local Chrome/Chromium suite.
   **Expected:** All product/security/build/dry-run/browser tests pass. Any advisory or existing build warning is reported, never hidden.
4. Generate a whole-branch review package and request one fresh independent Critical/Important review. Fix confirmed findings in one test-first pass and rerun affected plus full suites.
5. Write the verification report with exact commits, changed files, commands, counts, failures observed/fixed, security findings, limitations, and production-readiness assessment.
6. Package tracked Step 9B source/docs only, compute SHA-256, and verify both repositories are clean.
7. Commit final docs locally. Do not push, merge, deploy, or enable configuration.

## Review focus

- Forged, expired, cross-actor, or replayed preview receipts.
- Race or crash windows between manual ledger, Step 9A checkpoint, lease, and deterministic output publication.
- Any terminal success reachable while a lease is active or source changed after processing.
- Any forced orphan-lease reclamation without a real execution fence.
- Direct start bypass, browser-controlled actor/policy/version/request identifiers, broad role implication, or missing independent refresh gate.
- Storage keys, raw evidence, internal exceptions, tokens, JWTs, email, or actor identity crossing CHUCK/LYNX/browser projections.
- Automatic page-load work, polling, retry, queue, schedule, Slack collection, external fetch, graph replacement, or case reassessment.
- Any Wrangler/package/lockfile/binding/resource change or enabled production/write/ingestion flag.
