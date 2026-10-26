# MI09A Bounded Job Foundation Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add the disabled-by-default Step 9A workload identity, admission, checkpoint, lease, and sanitized status foundation without dispatching or processing work.

**Architecture:** CHUCK Automation owns pure gate and policy checks. CHUCK Data Engine owns signed R2 compare-and-swap state and the existing workspace gateway exposes one read-only status operation. LYNX projects that operation through its existing authenticated private gateway. No existing queue, cron, binding, database, or public UI behavior changes.

**Tech Stack:** Cloudflare Workers ES modules, R2 conditional writes, Web Crypto HMAC/SHA-256, Node test runner, TypeScript, Vite, Wrangler, Playwright/Chromium where available.

**Spec:** `docs/superpowers/specs/2026-10-26-mi09a-bounded-job-foundation-design.md`

---

## Global constraints

- Work only in `MI09A/Chuck` and `MI09A/Lynx` on `codex/mi-09a-bounded-foundation-20261026`.
- Keep all six MI09 flags absent from Wrangler configuration and false by default.
- Do not connect new code to queue producers, queue consumers, or scheduled handlers.
- Do not add dependencies, Workers, D1 databases, R2 buckets, bindings, secrets, or paid services.
- Use fictional opaque identifiers in tests.
- Write a failing behavioral test before each implementation slice.
- Commit each completed task locally. Do not push, merge, deploy, or run GitHub Actions.

### Task 1: Pure activation, policy, and schedule boundary

**Files:**
- Create: `chuck-automation/src/features/intelligence/workspaceAdmission.js`
- Create: `chuck-automation/src/features/intelligence/workspaceScheduler.js`
- Create: `chuck-automation/tests/mi09-admission.test.mjs`
- Create: `chuck-automation/tests/mi09-schedule-disabled.test.mjs`
- Create: `chuck-automation/tests/mi09-existing-queue-regression.test.mjs`

**Steps:**

1. Add tests for exact-true flags, strict policy validation, approved enabled policies, rejected client-supplied or unknown fields, and disabled schedule previews with no queue or service calls.
2. Run `node --test tests/mi09-admission.test.mjs tests/mi09-schedule-disabled.test.mjs tests/mi09-existing-queue-regression.test.mjs` and confirm failure because the modules do not exist.
3. Implement the smallest pure modules that satisfy the tests. Preserve the existing worker entry point and queue handlers unchanged.
4. Run the focused tests and `npm run check:two-worker`.
5. Commit as `feat(mi09): add disabled workload policy boundary`.

### Task 2: Deterministic work identity and quota admission

**Files:**
- Create: `chuck-data-engine/src/features/intelligence/workspaceJobManifest.js`
- Create: `chuck-data-engine/src/features/intelligence/workspaceCheckpoints.js`
- Create: `chuck-data-engine/tests/mi09-admission.test.mjs`

**Steps:**

1. Add tests for canonical work IDs, all required identity facts, strict operation and identifier validation, queue payload allowlisting, exact-retry idempotency, daily quota, a parallel final-slot race, UTC-day isolation, scope isolation, stale revisions, corrupt signatures, and unavailable R2.
2. Run `node --test tests/mi09-admission.test.mjs` and confirm the expected missing-module or missing-export failure.
3. Implement strict schemas, SHA-256 canonical identity, signed single-head quota records, conditional writes, bounded conflict retries, and immutable admission receipts.
4. Run the focused test and the relevant existing intelligence store tests.
5. Commit as `feat(mi09): add bounded quota admission`.

### Task 3: Immutable manifests, checkpoints, leases, and status projection

**Files:**
- Modify: `chuck-data-engine/src/features/intelligence/workspaceCheckpoints.js`
- Create: `chuck-data-engine/tests/mi09-checkpoint.test.mjs`
- Create: `chuck-data-engine/tests/mi09-r2-runtime.test.mjs`

**Steps:**

1. Add tests for create-once manifests, immutable checkpoint history, conditional head advancement, exact-retry repair, one-active-job lease enforcement, lease release with stale-revision rejection, safe status fields, and raw-field exclusion.
2. Run the tests and confirm they fail for absent behavior.
3. Implement signed heads, immutable revision records, lease compare-and-swap operations, and an explicit allowlisted status projector.
4. Run the focused tests and the workerd R2 integration test.
5. Commit as `feat(mi09): persist job checkpoints and leases`.

### Task 4: Read-only workspace and LYNX gateway projection

**Files:**
- Modify: `chuck-data-engine/src/features/intelligence/workspaceGateway.js`
- Modify or create the narrow backend adapter selected by the existing gateway contract.
- Create: `chuck-data-engine/tests/mi09-gateway.test.mjs`
- Modify: `Lynx/src/integrations/market-intelligence/private-gateway.ts`
- Create: `Lynx/src/integrations/market-intelligence/workspace-job-gateway.test.mjs`

**Steps:**

1. Add CHUCK tests for the exact `job-status` read operation, actor scope checks, invalid IDs, absent records, and safe response shape.
2. Add LYNX tests for the exact `workspace-job-status` route, private gate, read token, strict job ID, downstream request, scope isolation, and response allowlisting.
3. Run both focused suites and confirm expected failures.
4. Implement the narrow read-only adapters using existing authentication and service-binding paths. Add no write endpoint and no public preload.
5. Run focused suites, `npx tsc --noEmit`, and `npm run build` in LYNX.
6. Commit CHUCK and LYNX locally with `feat(mi09): expose safe job status`.

### Task 5: Operational documentation and full verification

**Files:**
- Create: `docs/CHUCK-LYNX-MI09A-FOUNDATION.md`
- Create: `docs/MI09-FLAG-MATRIX-ROLLBACK.md`
- Create: `MI09A/VERIFICATION_REPORT.md` outside the repositories
- Create: `MI09A/CHUCK_LYNX_MI09A_LOCAL_COMPLETE_NOT_DEPLOYED_20261026.zip` outside the repositories

**Steps:**

1. Document schemas, namespaces, policy limits, gate matrix, failure modes, monitoring fields, rollback, and the explicit Step 9A non-goals.
2. Verify there are no new bindings, cron triggers, dependency changes, queue sends, external fetches, or enabled flags.
3. Run fresh CHUCK Automation, Data Engine, and Client Intelligence regression checks.
4. Run fresh LYNX tests, TypeScript, production build, Wrangler dry-runs, and available Chromium tests.
5. Run dependency advisory audits already authorized by the user and record unresolved findings without suppressing them.
6. Request a fresh code review, address Critical and Important findings test-first, and rerun affected plus full checks.
7. Record exact commits, changed files, pass/fail output, security findings, limitations, and readiness. Package tracked Step 9A source and documents only.

