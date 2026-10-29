# CHUCK × LYNX Market Intelligence — Steps 6–10 Handoff

**Current status supplement:** [MI06–10 source and deployment status](MI06-10-RELEASE-STATUS-20261029.md) supersedes the historical deployment, missing-secret and dependency findings below. The inactive code release is deployed; private activation and operational/business acceptance remain HOLD. The user subsequently authorized source publication on the isolated development branches; no default-branch merge is included.

**Prepared:** 2026-10-29, Asia/Kolkata
**State:** Local engineering handoff; Step 10 remains **HOLD / incomplete**.
**Authorization:** No deployment, GitHub push/merge, production configuration change, scheduled activation, or feature-flag activation is authorized.

**Latest continuation:** `../READINESS_20261029/READINESS_REPORT.txt` relative to the Chuck repository root supersedes earlier verification and dependency findings below. The local Data Engine suite is now 360/360, LYNX 207/207, and both dependency audits are zero after remediation. Targeted dispatch/graph review fixes and additional restore drills are verified. Read-only Cloudflare baseline/queue ownership inspection is recorded in the confirmed account; full live acceptance remains HOLD, including strategy-pilot flag drift and missing read/write credential bindings. Preserve the dirty worktrees and use the new source inventory.

## 1. Executive summary

The implementation path for Market Intelligence Steps 6–10 is present in two isolated working trees. The work establishes authorized case/review and source-rights workflows, deterministic assessment, bounded/manual work execution, controlled queue dispatch, and a private operating overview.

This is not a production-ready release. A later local continuation resolved the sandbox test blocks through reviewed command escalation, repaired Overview defects, and completed full relevant regression, actual-workerd/R2, build, four dry-run and twelve Chromium suites. See the final snapshot in `CHUCK-LYNX-RELEASE-ACCEPTANCE.md` and `../MI10_VERIFICATION_20261029/STEP10_LOCAL_VERIFICATION_REPORT.txt` from the Chuck repository root for current evidence. One high and three low dependency advisories remain. Owner/live acceptance remains open.

**Immediate disposition:** preserve the isolated worktrees and all uncommitted edits; keep optional gates off. Sections 6–9 below retain the earlier handoff's historical verification/permission checklist and are superseded by the final local snapshot where evidence is now available. Do not repeat those resolved checks merely because the historical checklist is unchecked. Resolve security and owner/live gates before any separately authorized release; do not deploy or enable features as a workaround.

## 2. Source of truth and workspace

Use the current `GapCompletion` worktrees, not an older Desktop snapshot or stale ZIP:

| Repository | Working tree | Branch | HEAD observed for this handoff |
|---|---|---|---|
| CHUCK | `C:\Users\Karanbarua01\Documents\ChatGPT\PMX\MI09C3\GapCompletion\Chuck` | `codex/mi06-09-gap-completion-20261029` | `59f5e0d77bf4088d26adebc71e18de8ac26642f8` |
| LYNX | `C:\Users\Karanbarua01\Documents\ChatGPT\PMX\MI09C3\GapCompletion\Lynx` | `codex/mi06-09-gap-completion-20261029` | `1de5aa95fd3504da99ea2fc24a8275943d559354` |

Both trees contain uncommitted changes. Preserve them; do not reset, overwrite, merge, or switch branches. The status was clean only in the earlier handoff's 9C-2 starting checkout, not in these current implementation trees.

Historical 9C-2 reference commits from the earlier handoff (not current HEADs):

- CHUCK: `127ee51b3ddc28ba4424a19cb2b1b6b2be045448`
- LYNX: `3e8c3bcbc094e39f84ca81254f40f8470aafdb43`

The current branch and worktrees contain later local edits. No commit was created during this work.

### Applicable references

- [CHUCK-LYNX-RELEASE-ACCEPTANCE.md](./CHUCK-LYNX-RELEASE-ACCEPTANCE.md) — current HOLD decision, acceptance gates, and latest verification snapshot.
- [CHUCK-LYNX-OPERATIONS.md](./CHUCK-LYNX-OPERATIONS.md) — draft operational boundaries and recovery principles; not an approved production runbook.
- [CHUCK-LYNX-MI07-EXTERNAL-LIBRARY.md](./CHUCK-LYNX-MI07-EXTERNAL-LIBRARY.md) — source rights and shared evidence library.
- [CHUCK-LYNX-MI09A-FOUNDATION.md](./CHUCK-LYNX-MI09A-FOUNDATION.md) — bounded admission, job, checkpoint, quota, and lease foundation.
- [CHUCK-LYNX-MI09B-MANUAL-REFRESH.md](./CHUCK-LYNX-MI09B-MANUAL-REFRESH.md) — reviewer-driven refresh, plus queue-dispatch notes.
- [MI09C3-FLAGS-RECOVERY-ROLLBACK.txt](./MI09C3-FLAGS-RECOVERY-ROLLBACK.txt) — Step 9C-3 gates, dispatch, retry, and recovery contract.
- [MI09-FLAG-MATRIX-ROLLBACK.md](./MI09-FLAG-MATRIX-ROLLBACK.md) and [MI07-INDEX-MIGRATION-ROLLBACK.md](./MI07-INDEX-MIGRATION-ROLLBACK.md) — related flag/rollback and deferred index decisions.

The roadmap/source requirements remain authoritative. The original implementation guide was identified as:
`C:\Users\Karanbarua01\Downloads\CHUCK_LYNX_Extremely_Detailed_Steps_7_8_9_10_Implementation_Guide_2026-10-23.txt`
Step 9 sections 9.1–9.24 were in scope; external HTTP work was deferred. Do not substitute historical draft notes for the current source or treat this handoff as a new deployed contract.

## 3. Architecture and safety invariants

- **Data Engine is authoritative** for source rights, signed records, quotas, revisions, leases, processing, and publication.
- **Automation owns the existing queue consumer** and relays one explicitly approved opaque dispatch reference to Data Engine through its existing service binding. Queue delivery is not authorization.
- **LYNX is the private user-facing boundary.** It verifies Access identity and actor policy, enforces exact route/body contracts, and exposes only sanitized projections.
- Use the existing private R2 archive and existing Workers/bindings. No new database, bucket, queue, scheduled worker, external fetcher, paid model, or public endpoint is part of this plan.
- Rights, actor, scope, source revision, policy/rulebook/capability pins, target revision, idempotency, quota, and lease checks remain server-side. A browser or queue message cannot supply trusted authority.
- Automatic collection, scheduled work, generic dispatch, browser writes, and other optional gates remain absent or false unless a separately approved release explicitly changes them. Current source-only work did not activate them.
- Partial, stale, unavailable, unknown, and ambiguous are distinct states. Never report a partial scan as a complete total, `outcome_unknown` as success, a human-reported outcome as independently verified, or unavailable verification as zero.
- Recovery is exact and explicit. Do not force-reclaim a live/ambiguous lease, rerun unknown work blindly, or delete broad R2/D1/queue data as rollback.
- Use fictional/disposable test fixtures. Do not include production secrets, tokens, private source text, customer identifiers, or account-level usage assumptions in test artifacts.

## 4. Whole-plan roadmap and completion criteria

“Implemented locally” means source exists in these working trees; it does not mean independently reviewed, deployed, operationally accepted, or production-ready.

### Step 6 — Authorized case and human-review foundation

**Purpose:** establish the bounded intelligence case lifecycle and its explicit human review, decision, action, and reported-outcome records.

**Expected behavior and acceptance:**

- Private reads/writes are actor-, role-, and client-scope authorized; writes require the intended distinct permission and request protections.
- Case/event records are revisioned, immutable or append-only where specified, idempotent, and safe under concurrent updates.
- Human reviews, decisions, actions, and reported outcomes are distinguishable; recorded actions are not executed actions, and reported outcomes are not independently verified outcomes.
- Stale source/assessment or insufficient authorization fails closed. Public/browser projections omit raw evidence, storage keys, signatures, credentials, and internal errors.
- LYNX UI requires explicit user actions for private reads/writes and clears private state appropriately.

**Current state:** the Step 6 contracts and case/review surfaces are present and reused by Steps 7–10. Prior focused verification was recorded historically; the latest release checklist leaves owner/business acceptance open. Re-run affected contracts as part of the complete regression pass.

### Step 7 — Source rights and shared evidence library

**Purpose:** accept manually captured, source-pinned evidence under explicit reuse/retention rights; support independent review and rights withdrawal; allow authorized cases to depend on currently permitted evidence.

**Expected behavior and acceptance:**

- No autonomous publisher crawling or arbitrary URL fetching. URL reachability is not evidence of reuse rights.
- Source revisions, actor/scope permissions, reviewer actions, content hashes, and signed manifests are validated and recoverable.
- Approval is separate from submission; restricted/prohibited material is not approved; unknown rights cannot be upgraded by inference.
- Revocation suppresses dependent case/detail/history/directory projections and prevents stale derived publication.
- Existing R2 archive remains authoritative. The search/index decision remains explicitly pending; do not add an MI-10 D1 index by assumption.

**Current state:** local source-rights/library implementation is described in the MI-07 reference doc. Rights, retention, publisher allowlists, independent reviewer/revoker roles, signing-key recovery, index choice, and production parity still need owner decisions. Actual-workerd/R2 tests remain blocked by the current sandbox loopback restriction.

### Step 8 — Deterministic assessment

**Purpose:** produce evidence-linked, deterministic assessment outputs under pinned capability/rulebook/context revisions, without presenting a recommendation as a verified fact or an automatically executable decision.

**Expected behavior and acceptance:**

- Assessment input pins and current source rights are checked at admission and publication.
- Explicit checkpoint progression, CAS/revision handling, bounded resource work, exact retry, and partial-publication recovery are tested.
- Stale/revoked source, changed context, changed capability/rulebook/policy, concurrent command, and ambiguous failure cannot publish false success.
- Outputs preserve uncertainty, missing evidence, and human-review requirements; no independent outcome verification is implied.

**Current state:** deterministic assessment and review paths are present locally. Capability/rulebook owners must review assertions and false-positive/negative-fit cases. Several actual-workerd/R2 test cases are among the failures blocked by sandbox `EACCES`; recovery and review acceptance remain open.

### Step 9A — Bounded job foundation

**Purpose:** introduce safe records for future work without enabling it: strict policy, source-pinned work identity, quota admission, job manifests/checkpoints, one-active-job leases, and safe status.

**Expected behavior and acceptance:**

- Exact gate strings and server-owned policy are required; missing gates deny work.
- Admission, quota, immutable receipt, checkpoint history, and lease history use signed records, conditional writes/CAS, bounded progress, and exact retries.
- Concurrent quota/lease races admit only the intended work; stale revisions and tampered chains fail closed.
- A work/job status projection excludes sensitive source, actor, prompt/output, and storage data.
- Step 9A alone does not fetch, extract, queue, schedule, or execute work.

**Current state:** implementation and contracts are described in [CHUCK-LYNX-MI09A-FOUNDATION.md](./CHUCK-LYNX-MI09A-FOUNDATION.md). Historical 9C-2 test results were positive, but current workerd-backed R2 acceptance is blocked and must be rerun.

### Step 9B — Explicit reviewer-driven manual refresh

**Purpose:** permit an authorized reviewer to preview and manually advance one exact, already-archived source revision through deterministic work, with quotas, pins, leases, and recoverable receipts.

**Expected behavior and acceptance:**

- Preview is read-only and signs a short-lived actor-bound approval; start/advance require current grants, exact revisions, CSRF/origin protection at LYNX, and distinct CHUCK write capability.
- One explicit command advances one bounded unit. No source fetching, automatic case reassessment, queueing, scheduling, or browser polling is introduced.
- Exact retries repair only a provable durable suffix; ambiguous running work is not force-reclaimed.
- Pause/failure/success transitions preserve lease ordering and never claim outcome verification.

**Current state:** local contract and implementation are documented in [CHUCK-LYNX-MI09B-MANUAL-REFRESH.md](./CHUCK-LYNX-MI09B-MANUAL-REFRESH.md). The release gate must keep refresh and write flags off pending the full recovery and owner acceptance work.

### Step 9C — Controlled dispatch through existing queue/cron paths

**Purpose:** dispatch explicitly approved connected-refresh, manual-refresh, and selected batch work through the existing queue consumer and Data Engine service binding, with bounded retries, pause/quarantine, and truthful status.

**Sub-sequence:**

1. **9C-1 selective batch:** an authorized reviewer selects a bounded set of existing approved source revisions; every advance is explicit and source/policy/revision pinned.
2. **9C-2 connected refresh:** connect only the existing controlled refresh/checkpoint path; keep its own scheduler/gates distinct.
3. **9C-3 generic dispatch:** admit exactly one approved dispatch reference for one existing manual-refresh checkpoint or one selected-batch checkpoint. Queue payload carries only schema/type and opaque matching request/dispatch IDs. Automation relays via existing binding; Data Engine rechecks signed ticket and current policy.

**Expected behavior and acceptance:**

- No queue message supplies actor, scope, rights, source evidence, secret, token, or authority.
- Distinct server flags/policy gate admission and execution; all automatic gates remain off in delivered configuration.
- Retry count/backoff is bounded. Permanent/ambiguous failure requires explicit review; target reservations prevent parallel commands; a running claim cannot be stolen.
- Reconciliation can prove and publish a durable suffix without re-entering the processor. Unknown work stays unknown.
- Queue completion, target phase, and human verification remain separate status dimensions.
- Existing queue consumer and cron ownership remain intact; cron does not silently schedule manual/batch tickets. Existing unrelated cleanup behavior must remain unaffected.
- Replay, duplicate, concurrency, post-engine/pre-outer-ledger crash, policy/source changes, zero-work completion, stale status, and recovery reachability are directly tested.

**Current state:** the local 9C-3 implementation and retry regression exist in these worktrees; queue retry tests passed 6/6 and Automation `test:two-worker` passed. Full workerd/R2 validation, explicit cron parity and reconciliation probes, independent review, and operations approval remain open. See [MI09C3-FLAGS-RECOVERY-ROLLBACK.txt](./MI09C3-FLAGS-RECOVERY-ROLLBACK.txt).

### Step 10 — Authorized operating Overview and release acceptance

**Purpose:** give authorized operators a private, bounded Overview with truthful scope/freshness/partial/unavailable semantics, plus recovery/runbook and release gates.

**Implemented locally:**

- Data Engine aggregate reads existing authorized cases/events and does not add a new index.
- Scope is fixed to `client_private:bremer`; browser-supplied actor/scope is rejected.
- Scans are bounded at 50 case records, 50 events per current case, and the shared 400-operation R2 request-work ceiling. Incomplete/stale reads are partial, never complete totals.
- Case/review state is a `current_snapshot`; accepted human events are period counts in a half-open UTC period with bounded dates.
- Reported outcomes remain unverified; independent verification is `unavailable`, never zero.
- LYNX strictly validates/allowlists the response, sends explicit same-origin/no-store reads only, and clears private UI state on page/visibility transitions.
- Draft operations and release acceptance documents describe scope, operating boundaries, owners, recovery, and hold conditions.

**Current state:** focused tests and LYNX build pass. Browser behavior, full relevant CHUCK regressions, all affected Wrangler dry-runs, complete recovery drills, production/source parity, account-wide budget, named owners, pilot, and business acceptance remain open. Step 10 is not complete.

## 5. Current implementation map

The list below is a navigation aid, not a complete changed-file inventory. Use `git status --short` in each worktree before editing or generating a final manifest.

### CHUCK

- Step 9 queue relay/retry:
  - `chuck-automation/src/features/intelligence/workspaceDispatch.js`
  - `chuck-automation/src/infrastructure/requestPipeline.js`
  - `chuck-automation/tests/mi09-queue-retry.test.mjs`
- Data Engine dispatch authorization, routes, and implementation:
  - `chuck-data-engine/src/features/intelligence/workspaceApprovedDispatch.js`
  - `chuck-data-engine/src/features/intelligence/workspaceDispatchAuthorization.js`
  - `chuck-data-engine/src/features/intelligence/workspaceGateway.js`
  - `chuck-data-engine/src/data-engine-worker.js`
  - `chuck-data-engine/tests/mi09c3-approved-dispatch.test.mjs`
  - `chuck-data-engine/tests/workspace-gateway.test.mjs`
- Step 10 aggregate and regression coverage:
  - `chuck-data-engine/src/features/intelligence/workspaceOverview.js`
  - `chuck-data-engine/tests/mi10-workspace-overview.test.mjs`
  - `chuck-data-engine/tests/mi10-source-revocation.test.mjs`
- Operational/release documentation: this file, [CHUCK-LYNX-OPERATIONS.md](./CHUCK-LYNX-OPERATIONS.md), [CHUCK-LYNX-RELEASE-ACCEPTANCE.md](./CHUCK-LYNX-RELEASE-ACCEPTANCE.md), and the MI09C3 gate/recovery notes.

### LYNX

- Strict private projection and route contract:
  - `src/integrations/market-intelligence/workspace-read.ts`
  - `src/integrations/market-intelligence/private-gateway.ts`
  - `src/integrations/market-intelligence/workspace-overview.test.mjs`
  - `src/integrations/market-intelligence/private-gateway.test.mjs`
- Bounded JSON request/response streams:
  - `src/integrations/market-intelligence/bounded-json.ts`
  - `src/integrations/market-intelligence/bounded-json.test.mjs`
- UI and API wiring:
  - `src/features/karan/market-analytics/components/overview-intelligence-dashboard.tsx`
  - `src/features/karan/market-analytics/components/intelligence-panels.tsx`
  - `src/features/karan/market-analytics/lib/private-api.ts`

## 6. Verification evidence — do not overstate

### Passed in the current continuation

| Check | Result | Qualification |
|---|---:|---|
| CHUCK Step 10 overview, rights-withdrawal, and workspace gateway | 15 passed, 0 failed | Focused Node test selection only. |
| LYNX Overview/private gateway/refresh gateway/bounded JSON | 26 passed, 0 failed | Focused Node test selection. |
| LYNX complete Node test suite | 204 passed, 0 failed | Current local LYNX worktree. |
| LYNX `npm run build` | Passed | `tsc --noEmit` and Vite build; Vite reported the existing large-chunk advisory. |
| CHUCK Automation queue retry | 6 passed, 0 failed | Focused test file. |
| CHUCK Automation `npm run test:two-worker` | Passed | Existing command; includes existing expected diagnostic output in one guard test. |
| `git diff --check` | Passed in both trees | Does not imply tests or release acceptance. |

Earlier focused Step 10 results recorded in the prior checkpoint were CHUCK 29/29 and LYNX 26/26. The CHUCK engine focused selection was re-run and passed 15/15; use the fresh count for that selected run rather than adding counts across overlapping selections.

### Blocked or incomplete

| Check | Observed result | Required next action |
|---|---|---|
| CHUCK broad Data Engine Node suite | Multiple actual-workerd/R2 tests failed; broad run remained active over nine minutes and was stopped. | Permit the required local loopback behavior in the sandbox, then rerun isolated failing tests and the whole relevant suite. |
| Isolated actual-workerd test | `TypeError: fetch failed`, caused by `connect EACCES 127.0.0.1:<ephemeral-port>` from the worker process. | This is consistent with sandbox loopback restriction; allow local ephemeral loopback for the test process and rerun. If it then fails differently, diagnose that as a potential test/product issue. |
| Wrangler Data Engine and Automation dry-runs | `EPERM` writing logs/metrics below `C:\Users\Karanbarua01\AppData\Roaming\xdg.config\.wrangler`. | Allow only the required Wrangler metadata path in sandbox policy, then rerun dry-runs. Do not bypass the policy or relocate around it without approval. |
| Browser end-to-end smoke | Playwright package is unavailable in the current worktrees. Integrated browser could not connect to the isolated local Vite preview. A shared tab showed the existing Overview shell, not evidence that the new explicit-load card/API flow was exercised. | Use the project’s approved Playwright/Chrome runner if available; otherwise agree a permitted browser-test setup before adding dependencies. Verify explicit load, no auto-fetch/polling/storage, authorized denial, partial/unavailable projections, navigation/visibility clearing, responsive/keyboard use, and Domain Engine/SDR/CQI compatibility. |
| Live/source parity and business acceptance | Not inspected or granted. | Named owners must approve exact sources, grants, budget, source parity, pilot, recovery, and release evidence. |

Historical 9C-2 verification in the earlier handoff (298 CHUCK Data Engine tests, 184 LYNX tests, browser tests, and four dry-runs) is not a current Step 10 result and is not independent approval.

## 7. Sandbox permissions needed

The current blockers are sandbox restrictions, not permission to deploy:

1. **Local test networking:** permit local loopback TCP for `127.0.0.1` and ephemeral ports for local workerd/Miniflare tests and an isolated local preview. The reproduced error was `connect EACCES` to `127.0.0.1:<ephemeral-port>`.
2. **Wrangler local state:** permit Wrangler to create/update its own logs and metrics under `C:\Users\Karanbarua01\AppData\Roaming\xdg.config\.wrangler`.
3. **Browser runner:** ensure the chosen local browser runner can reach the authorized local preview. Do not expose it publicly.

Ask for the least privilege needed for those local checks only. Do not grant Cloudflare production access, secrets, deployment rights, or broad filesystem access as a test workaround. If policy remains unchanged, record the affected checks as blocked and stop; never retry the same denied path using another tool or language.

## 8. Ordered continuation checklist

Proceed in order. Keep the work local, use fictional/disposable fixtures, and stop at any sandbox denial.

### A. Reconfirm exact state and preserve changes

- [ ] Run `git status --short --branch`, `git rev-parse HEAD`, `git log -5 --oneline`, and `git worktree list` in both current `GapCompletion` repositories.
- [ ] Read any applicable `AGENTS.md` in the repository/parent chain.
- [ ] Confirm the branch, HEADs, and dirty files still match Section 2; preserve any new user edits and resolve no conflicts by reset.
- [ ] Do not switch to the old Desktop checkout or recreate earlier work from stale drafts.

### B. Resolve the local runtime blocks, then rerun safely

- [ ] After local loopback is explicitly permitted, run each previously failing workerd/R2 test individually first: MI07 `external-r2-runtime.test.mjs`; MI08 `mi08-r2-runtime.test.mjs`; MI09A `mi09-r2-runtime.test.mjs`; MI09C `mi09c-r2-runtime.test.mjs` (including both test cases).
- [ ] Confirm failures are no longer `EACCES`. Diagnose and fix actual assertion/application regressions surgically with regression tests; do not mask, skip, retry indefinitely, or reclassify assertion failures as sandbox noise.
- [ ] Run Step 10 focused CHUCK tests and relevant MI-09 suites; then run the complete relevant CHUCK Data Engine suite and record exact totals and runtime.
- [ ] Re-run CHUCK Automation queue retry and `test:two-worker` after any code fix.
- [ ] Re-run LYNX focused/full Node tests, typecheck, and production build after any LYNX change.
- [ ] After the Wrangler metadata path is permitted, dry-run every affected Worker (at minimum CHUCK Data Engine and Automation; include any affected client-intelligence and LYNX shared Worker configurations). Dry-run only; no deploy command.
- [ ] Validate delivered configuration still leaves all new/automatic gates absent or false.

### C. Browser and recovery acceptance

- [ ] With an approved local browser runner, execute the MI-10 Overview smoke using only intercepted/fake fictional responses.
- [ ] Prove no request until explicit click; exactly the private read endpoint on click; no polling or persistence; state clears after navigation/pagehide/visibility loss; a fresh explicit read is required.
- [ ] Cover 401/403, partial and unavailable states, stale/revoked dependency, malformed/oversized response, period bounds, keyboard access, mobile viewport, and existing Domain Engine/SDR/CQI route behavior.
- [ ] Add or reuse a browser regression test only under the repository’s established runner. Do not install a new package or alter shared app behavior just to obtain a green smoke.
- [ ] Complete disposable-fixture recovery drills for rights revocation; immutable/R2 partial publication and exact retry; queue duplicate/replay and retry exhaustion; pause/quarantine; ambiguous-running status; explicit reconciliation; and rollback compatibility.
- [ ] Specifically probe 9C-2 risks before enabling any adapter: duplicate/concurrent graph commands; crash after engine output and before outer refresh-ledger CAS; exact retry after MI08 checkpoint success/outer commit failure; changed/deleted/revoked evidence in completed batches; graph/case/capability/context/rulebook/policy changes mid-operation; zero affected cases at `case_batch_ready`; read/status freshness; and reachable safe reconciliation.
- [ ] Confirm no test sends to production, fetches public sources, writes production R2/D1, or invokes paid/external AI.

### D. Review and non-code release gates

- [ ] Update the acceptance checklist and operations draft only with evidence actually produced by the reruns.
- [ ] Complete independent source review of the 9C-2 and 9C-3 contracts; historical reviews were not complete.
- [ ] Obtain named CHUCK/LYNX maintainers’ approval of exact source SHAs and deployed-source/binding parity (including shared LYNX Worker routes).
- [ ] Obtain Access administrator approval of identities, exact actor/scope permissions, and negative-scope tests.
- [ ] Obtain source-rights approval for every source, reuse, and retention rule; decide the shared index question explicitly.
- [ ] Obtain capability/rulebook review and define independent outcome-verification evidence/dispute handling.
- [ ] Name budget, incident, recovery, backup/restore, rollback, and business owners; measure actual account-wide usage and approve a budget. Local code bounds are not an invoice cap.
- [ ] Run an separately authorized read-only pilot and obtain business acceptance with date, exact tested versions/hashes, scope, and known limitations.
- [ ] Any write pilot or production change requires its own explicit authorization and release review. This handoff grants neither.

### E. Definition of complete

Do not call Steps 6–10 complete or production-ready until all applicable local regression, workerd/R2, build, dry-run, browser, recovery, and independent-review checks have evidence; all defects discovered are fixed and retested; all named live/business gates have written approval; and the deployment decision is separately authorized. A passing build alone is not completion.

## 9. Commands for the next local pass

Run commands from the stated repository directories. These are local tests/dry-runs; do not replace them with deployment commands.

```powershell
# CHUCK Data Engine
Set-Location 'C:\Users\Karanbarua01\Documents\ChatGPT\PMX\MI09C3\GapCompletion\Chuck\chuck-data-engine'
node --test tests\mi10-workspace-overview.test.mjs tests\mi10-source-revocation.test.mjs tests\workspace-gateway.test.mjs
node --test tests\external-r2-runtime.test.mjs
node --test tests\mi08-r2-runtime.test.mjs
node --test tests\mi09-r2-runtime.test.mjs
node --test tests\mi09c-r2-runtime.test.mjs
npm.cmd run dry-run

# CHUCK Automation
Set-Location 'C:\Users\Karanbarua01\Documents\ChatGPT\PMX\MI09C3\GapCompletion\Chuck\chuck-automation'
node --test tests\mi09-queue-retry.test.mjs
npm.cmd run test:two-worker
npm.cmd run dry-run

# LYNX
Set-Location 'C:\Users\Karanbarua01\Documents\ChatGPT\PMX\MI09C3\GapCompletion\Lynx'
node --test
npm.cmd run build
```

The all-suite and Wrangler checks must be run only after the sandbox permissions are approved. Run each isolated R2 test first so an environment denial is immediately distinguishable from a product/test failure.

## 10. Final guardrails

- Keep all gates absent/off; do not add production configuration.
- No production deployment, push, merge, activation, real-data pilot, or account changes.
- Do not delete, rewrite, or broadly clean private R2/D1 objects or histories.
- Do not force-reclaim leases or repeat ambiguous work to make status appear successful.
- Preserve the current uncommitted work and update this handoff only after new evidence is observed.
- Until the checklist and owner gates are complete, describe the result as **local implementation/testing in progress; Step 10 HOLD**.
