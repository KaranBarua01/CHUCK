# CHUCK × LYNX Step 9C-1 Local Verification Report

Date: 2026-10-28  
Feature: selective, reviewer-controlled processing of approved archived-source revisions  
Deployment status: **NOT DEPLOYED**  
Push/merge/PR/GitHub Actions: **NONE**

## Executive assessment

The Step 9C-1 draft was integrated into isolated CHUCK and LYNX development branches based on the exact reviewed Step 9B commits, then hardened and tested in the complete local repositories. The implementation preserves immutable source pins, signed and actor-scoped command history, stale-revision checks, conditional R2 current heads, bounded explicit-click execution, and a separate human-review meaning for processed outcomes.

No Cloudflare deployment, production write, flag activation, secret/binding change, GitHub push, merge, pull request, or GitHub Actions run occurred. All new feature gates remain absent from Wrangler configuration and therefore default off.

Independent whole-branch review found no critical issue and its three important findings plus one minor operator-usability finding were fixed in one test-first remediation pass. Activation still requires a separate owner-approved deployment change, live binding/configuration review, and operator acceptance. This report does not authorize those actions.

## Exact repositories and branches

### CHUCK

- Worktree: `C:\Users\Karanbarua01\Documents\ChatGPT\PMX\MI09C1\Chuck`
- Branch: `codex/mi-09c1-selective-batch-20261028`
- Step 9B base: `115b583bc0a30f89e54e8a790728d0902360da7a`
- Verified code head before delivery documentation: `89105df`

### LYNX

- Worktree: `C:\Users\Karanbarua01\Documents\ChatGPT\PMX\MI09C1\Lynx`
- Branch: `codex/mi-09c1-selective-batch-20261028`
- Step 9B base: `fd26365a7fdb8e35d566bedf6e26a8a12edd2fb3`
- Verified code head after final review remediation: `f59aefe`

Both worktrees were clean before integration and remain isolated from the user’s other Step 9 development worktrees.

## Source package integrity

- Input: `CHUCK_LYNX_MI09C1_SOURCE_ONLY_2026-10-28.zip`
- SHA-256: `399e1d353909ec1733c8525c9dde9d73320ea9b414129c729d7697113a67e913`
- ZIP inventory: 40 safe entries; no traversal paths and no duplicate entry names.
- Manifest verification: 18/18 supplied source files matched their declared SHA-256 values.
- Integration policy: treated as an untrusted draft, compared against exact Step 9B bases, and independently reviewed/tested rather than copied as a certified result.

## Implemented behavior

- Bounded discovery of approved archived Bremer source revisions with an opaque, actor-bound preview.
- Exact source ID/hash/version selection and fresh source/quota/policy revalidation.
- Signed batch ledger with immutable per-revision history, conditional R2 heads, canonical request fingerprints, and actor-scoped idempotency.
- One selected source per explicit reviewer advance.
- Delegation to existing Step 9B admission, quota, lease, processing, and suffix-recovery controls.
- Pause and resume between sources or after an existing Step 9B pause.
- Fail-closed fencing for an ambiguous outer execution claim; no automatic second processor.
- Explicit reconciliation that may consume a verified durable Step 9B suffix but cannot start processing or steal an active lease.
- Server-only LYNX gateway with Cloudflare Access identity, same-origin CSRF, fixed operation allowlist, distinct write authorization, bounded request/response streams, and strict projections.
- Reviewer UI with zero preload, polling, automatic retry, scheduling, or automatic processing.
- Separate display semantics: a completed processing receipt is explicitly not human verification.

## Changed files

### CHUCK

- Added `workspaceBatchLedger.js`
- Added `workspaceChangeDiscovery.js`
- Added `workspaceSelectiveBatch.js`
- Modified `workspaceGateway.js`
- Modified the Step 9B contention test to wait until its active-lease precondition is observed
- Added five focused Step 9C-1 unit/contract test files, a real R2 runtime test, and fictional fixtures
- Added the design, execution plan, and this verification report

### LYNX

- Added the server batch gateway and gateway tests
- Added browser API, API tests, reviewer panel, panel contract tests, and Chromium smoke test
- Modified authorization environment typing, Market Intelligence hub mounting, and the Worker route

The exact machine-readable file inventory and patches are included in the source-only delivery package.

## Test results

### Focused and compatibility tests

| Area | Result |
|---|---:|
| Supplied CHUCK Step 9C-1 tests before hardening | 25 passed, 0 failed |
| Supplied LYNX Step 9C-1 tests before hardening | 9 passed, 0 failed |
| CHUCK Step 9B compatibility | 24 passed, 0 failed |
| LYNX Step 9B compatibility | 5 passed, 0 failed |
| Final CHUCK Step 9C-1 execution suite | 18 passed, 0 failed |
| Final LYNX API/panel/gateway remediation selection | 14 passed, 0 failed |
| LYNX Market Intelligence gateway/security selection | 48 passed, 0 failed |
| Combined Step 9B/9C real Miniflare R2 runtime | 3 passed, 0 failed |

The real R2 runtime suite covers conditional-head contention, immutable history, stale revisions, exact replay, pre-lease fencing, active-lease refusal, and durable-suffix-only reconciliation.

### Full local regression

| Repository / package | Command or scope | Result |
|---|---|---:|
| CHUCK automation | `npm run check` | passed |
| CHUCK data engine | `npm run check:two-worker` | passed |
| CHUCK data engine | all 32 `*.test.mjs` files | 283 passed, 0 failed after review remediation |
| CHUCK client intelligence | `npm run check` | 143 passed, 0 failed |
| LYNX | all `*.test.mjs` files | 176 passed, 0 failed |
| LYNX | `npm run typecheck` | passed |
| LYNX | production build | passed |

The final LYNX production build processed 1,986 modules. Vite emitted its existing large-chunk warning (approximately 1,215.01 kB JavaScript / 362.14 kB gzip); it was a warning, not a build failure.

### Chromium browser verification

Playwright’s separately bundled Chromium shell was not installed locally, so the first launch attempt failed before application execution. The suites were rerun against the already installed system Chrome channel without downloading a browser or changing dependencies.

- MI06 functional: passed
- MI06 race/concurrency: passed
- MI07: passed
- MI08: passed
- MI09B: passed
- MI09C-1: passed
- Total: 6/6 browser suites passed

### Wrangler dry-runs

All commands used Wrangler 4.129.0 and printed `--dry-run: exiting now.` No upload or deployment occurred.

| Worker | Dry-run result | Bundle size (gzip) |
|---|---|---:|
| CHUCK automation | passed | 2,693.10 KiB (600.79 KiB) |
| CHUCK data engine | passed | 2,175.35 KiB (456.84 KiB) |
| CHUCK client intelligence | passed | 258.46 KiB (50.83 KiB) |
| LYNX | passed, including 19 asset files | 121.21 KiB (24.95 KiB) |

## Diagnosed failures and fixes

1. The first real R2 test used a fictional fixture channel outside the production discovery allowlist. The fixture was corrected; production code was not weakened.
2. The first full CHUCK data-engine run passed 281/282 tests. An existing Step 9B contention test slept a fixed 10 ms before assuming that a lease was active; under full parallel load the second request could race before that precondition and correctly receive `STALE_REVISION`. The test now polls the public lease-status function until the active lease is actually observed, asserts that precondition, and then tests contention. Its affected suite passed 4/4, followed by the full 282/282 rerun.
3. The initial browser launch failure was environmental (missing bundled shell), not an application assertion. All six suites passed with installed Chrome.
4. The first new lost-response Chromium scenario created a second page, but its request interceptor was registered on the first page. The test timed out before receiving fictional status data. The scenario was corrected to reuse the intercepted page; no production code changed, and the full recovery flow then passed in installed Chrome.
5. The first post-review TypeScript run found two `unknown` values passed to a reason-code set. A narrow `unknown` type guard was added; `npm run typecheck` and the production build then passed.

No failing test was skipped, hidden, deleted, or weakened to obtain a green suite.

## Security findings

### Controls verified

- actor identity and role are derived server-side from Access;
- CHUCK reauthorizes the actor and source-review grant on every operation;
- fixed endpoint and field allowlists are applied at both LYNX and CHUCK boundaries;
- write token and read token must be distinct;
- mutation routes require same-origin CSRF;
- request and CHUCK response streams have enforced byte limits and cancellation;
- strict projections omit raw source contents, preview internals, command signatures, authorization claims, and service credentials;
- exact source/version, policy, quota, batch, job, execution, and expected-head revisions are rechecked;
- immutable history plus conditional current heads prevent blind overwrite;
- an active lease is never stolen or force-released;
- ambiguous recovery never automatically invokes a second processor;
- processed/completed status is not represented as human verified;
- diff secret scans found no credential-shaped additions.

### Dependency advisory audit

- CHUCK automation production tree: 0 vulnerabilities.
- CHUCK data-engine production tree: 0 vulnerabilities.
- LYNX production tree: 3 low-severity advisories, 0 moderate, 0 high, 0 critical.
- The LYNX findings are in the pre-existing `shadcn` / `@shadcn/registry` chain and `deepmerge` prototype-poisoning advisory `GHSA-gcqx-w48m-w2h4`. The audit-proposed remediation changes `shadcn` to `1.0.0` and is semver-major relative to the lockfile’s `^4.11.0` entry. Step 9C-1 did not add or change these dependencies, and an unrelated major/downgrade was not made silently.

This low-severity dependency debt should be resolved or formally accepted during the deployment-readiness review. It did not affect the local Step 9C-1 test result.

## Configuration and budget review

- `MI09C_SELECTIVE_BATCH_ENABLED` and `MI09C_CONNECTED_ENABLED` are absent from all Wrangler configuration checked.
- Existing ingestion, processing, workspace-write, and scheduled-dispatch flags remain false/absent.
- No Worker, Queue, Cron Trigger, database, R2 bucket, KV namespace, Durable Object, storage service, paid API, LLM, package, or dependency was added.
- No production data, secret, binding, route, or migration was read or modified.
- Tests use fictional identifiers and contents only.
- The implementation stays inside the existing Worker/R2/service-binding footprint; actual production spend remains an operational measurement rather than a source-test guarantee.

## Independent review

Final independent whole-branch review result:

- Critical: 0
- Important: 3, all fixed
- Minor: 1, fixed

The important findings and remediations were:

1. A `running`/`executing` pre-lease crash could not reach reconciliation from the UI or server operation. Reconciliation now accepts that exact inactive-lease state, inspects Step 9B without invoking its processor, consumes only an already durable suffix, or fences the source to `blocked`/`needs_operator`. The UI enables that explicit action; active leases remain refused.
2. The browser retained only an idempotency key after an ambiguous response and rebuilt revision fields from later status, creating a permanent idempotency conflict. It now stores the exact bounded revision-bound command in session storage, exposes an explicit receipt-recovery action after status reads or reloads, blocks a new checkpoint until resolution, and mints a new key only after the previous command is cleared.
3. The LYNX gateway accepted arbitrary upstream strings in metadata-shaped fields. Both gateway and browser layers now validate canonical UTC days and ISO instants, quota bounds/arithmetic, policy/version identifiers, encoded cursor shape, fixed reason codes, and replay timestamps; malformed upstream responses become the existing safe unavailable response.

The minor finding was also fixed: the panel displays the opaque admitted Step 9B job ID and directs the reviewer to existing manual refresh controls when operator recovery remains necessary.

Post-review evidence: CHUCK recovery suite 18/18; LYNX remediation selection 14/14; full CHUCK data-engine 283/283; full LYNX 176/176; TypeScript passed; production build passed; installed-Chrome lost-response/reload/recovery flow passed.

## Remaining blockers and production-readiness assessment

Source status: **locally verified and ready for owner review**.  
Deployment status: **not deployed and not activated**.  
Production status: **not yet authorized**.

Before any production activation, the owner must separately approve deployment; verify live Cloudflare service bindings, secrets, routes, Access policy, and operational runbook; decide the low-severity LYNX dependency advisory; conduct reviewer/operator acceptance with fictional or approved non-private data; and keep the Step 9C-1 flag off until that acceptance is complete.

Step 9C-2 connected refresh and case reassessment and Step 9C-3 automatic dispatch are explicitly outside this implementation.
