# MI09C-2 Connected Refresh Implementation Plan

> Execute test-first on `codex/mi-09c2-connected-refresh-20261029` in both
> repositories. Do not deploy, push, merge, or enable runtime flags.

## Task 1: Signed refresh ledger

**Files**

- Create `chuck-data-engine/src/features/intelligence/workspaceConnectedRefreshLedger.js`
- Create `chuck-data-engine/tests/mi09c2-ledger.test.mjs`

Write failing tests for actor authorization, completed-batch pins, exact retry,
idempotency conflict, stale revision, immutable history tampering, and CAS
races. Implement the minimum signed conditional ledger and rerun the test.

## Task 2: Dependency invalidation and MI08 adapter

**Files**

- Create `chuck-data-engine/src/features/intelligence/workspaceDependencyInvalidation.js`
- Create `chuck-data-engine/src/features/intelligence/workspaceCaseReassessment.js`
- Create `chuck-data-engine/tests/mi09c2-invalidation.test.mjs`

Write failing tests showing that only cases pinned to refreshed sources are
returned, stale/non-current cases are excluded, results are bounded and
deterministic, and no source text is projected. Add tests that the adapter
passes exact case pins into existing MI08 operations and preserves MI08's
separate verification status.

## Task 3: CHUCK orchestration and routes

**Files**

- Create `chuck-data-engine/src/features/intelligence/workspaceConnectedRefresh.js`
- Modify `chuck-data-engine/src/features/intelligence/workspaceGateway.js`
- Create `chuck-data-engine/tests/mi09c2-refresh.test.mjs`
- Create `chuck-data-engine/tests/mi09c2-gateway.test.mjs`
- Create `chuck-data-engine/tests/mi09c2-r2-runtime.test.mjs`

Write failing tests for the full forward-only state machine, one connected
checkpoint per request, two-case selection limit, one MI08 checkpoint per
request, batch/case staleness, feature-off behavior, safe route projection,
and real Miniflare conditional-write behavior. Implement and rerun.

## Task 4: LYNX server and browser contracts

**Files**

- Create `src/integrations/market-intelligence/workspace-connected-gateway.ts`
- Create `src/integrations/market-intelligence/workspace-connected-gateway.test.mjs`
- Modify `src/worker.ts`
- Create `src/features/karan/market-analytics/lib/workspace-connected-api.ts`
- Create `src/features/karan/market-analytics/lib/workspace-connected-api.test.mjs`

Write failing tests for Access/role/CSRF enforcement, exact request schemas,
feature-off behavior, response allowlists, timeout/error behavior, and stable
pending idempotency commands. Implement and rerun.

## Task 5: Reviewer panel and Chromium behavior

**Files**

- Create `src/features/karan/market-analytics/components/workspace-connected-panel.tsx`
- Modify the Market Analytics workspace composition point
- Create `src/features/karan/market-analytics/tests/mi09c2-browser-smoke.mjs`

Write a failing browser test for explicit reviewer actions, bounded case
selection, no background requests, ambiguous command recovery, and distinct
processing/human verification labels. Implement and rerun under Chromium.

## Task 6: Full verification and source-only handoff

Run CHUCK regression/security/R2 tests, LYNX Node/security tests, TypeScript,
production builds, Wrangler dry-runs, and available Chromium tests. Fix every
failure and rerun its affected suite. Inspect both diffs for secret/binding/
flag/resource changes. Create a source-only package and report exact bases,
heads, files, test results, security findings, blockers, and readiness. Stop
before push, merge, deploy, or production configuration.
