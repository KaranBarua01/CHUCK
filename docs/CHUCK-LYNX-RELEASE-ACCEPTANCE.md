# CHUCK × LYNX Release Acceptance

**Decision: HOLD — the bounded Step 10 Overview is locally tested; operational Step 10 acceptance remains incomplete.** This is a working checklist, not a release authorization or business acceptance. No production deployment, push, merge, or flag activation is authorized by this document.

## 2026-10-29 inactive development release supplement

The user separately authorized publishing the inactive development code while deferring OS authentication integration. This release is deployed to the existing `chuck-data-engine`, `chuck-automation`, and `lynx` Workers. Operational/business acceptance remains HOLD. The portable [release status and rollback references](MI06-10-RELEASE-STATUS-20261029.md) accompany this source publication. Detailed private local receipts, inventories and logs remain outside the source repository.

Both MI service secrets are now present on LYNX and the Data Engine. Private/workspace-write gates remain false; automatic ingestion and MI09 dispatch/scheduling remain disabled. Existing unrelated settings, including the older strategy-pilot flag, were preserved. All candidate binding identities, plaintext-variable hashes, runtime settings and existing handlers matched the captured live baseline. Live static asset hashes and disabled private routes were checked; no approved-data pilot or OS session verification was performed. The older evidence rows below describe pre-release gaps and must be read with this supplement and the release report.

## Current evidence

| Area | Current evidence | Acceptance state |
|---|---|---|
| Step 6 cases, reviews, decisions, actions, and reported outcomes | Existing R2-backed, revisioned contracts and event records; focused tests were previously run in these isolated worktrees. | Code present; owner/business acceptance open. |
| Step 7 source rights and shared library | Existing bounded source and rights workflows; no MI-10 D1 index is used by this Overview. | Rights and index decision require owner confirmation. |
| Step 8 deterministic assessment | Existing assessment, capability, and rulebook paths. | Capability/rulebook owner review and misleading-positive acceptance open. |
| Step 9 controlled work | Targeted independent review and fix review found three release defects and one recovery regression; all were reproduced and fixed. Final local Data Engine suite is 360/360, including native R2 dispatch recovery. | Targeted local review/verification complete; maintainer approval, live queue/cron parity and operational acceptance open. |
| Step 10 authorized Overview | Bremer-private bounded, private/no-store aggregate with explicit-load UI, freshness and unavailable operational status. Local suites, browser checks and dry-runs pass; dependency audits are now zero. | Local bounded Overview verified; final release approval and owner/live acceptance remain open. |
| Outcome truth | Reported outcomes remain unverified. The current Overview returns verified outcomes as unavailable because no independent verification workflow is implemented. | Correctly limited; business verification standard remains unapproved. |
| Production/source parity | Read-only active versions, service bindings, handlers, boolean gates and queue ownership inspected in the confirmed account; see readiness report. Existing strategy-pilot drift and missing read/write secret bindings identified. | Partial metadata parity only; full source/assets/Access/cron/credential parity and owner release decision open. |
| Business pilot | No live approved-data read/write journey or genuine business acceptance was performed. | Not accepted — release blocked. |
| Budget and incidents | No account-wide usage evidence, budget-owner sign-off, or named incident owner was supplied. | Unknown — release blocked. |

## MI-10 Overview contract

- Scope is fixed to `client_private:bremer`; browser-supplied actor or scope fields are not accepted.
- The Data Engine reads cases and case-event history through the existing authorization and source-revalidation paths. It does not expose case IDs, questions, event reasons, source text, or R2 keys in aggregate output.
- Scans stop at 50 case records, 50 events per current case, and 400 shared R2 request-work operations. Incomplete pages, stale dependencies, exhausted work budget, or stale event histories produce a `partial` response; incomplete case histories are not counted as complete event totals.
- Case lifecycle and review-state cards use `current_snapshot` semantics. Human review, decision, action, and outcome cards count distinct accepted event IDs recorded in the supplied UTC period.
- The period is half-open (`start <= recordedAt < end`), is bounded to 366 days, and cannot end in the future.
- Reported outcomes are counted only as unverified. The verified-outcome metric is `unavailable`, not a zero and not an order count.
- Source availability explicitly states that R2 was revalidated per request and indexed search was not used. Values are not an atomic point-in-time snapshot.
- The browser requires an explicit read action, uses `same-origin`/`no-store`, and clears the displayed aggregate on page hide or visibility loss. This does not yet prove every browser history, multi-tab, Access-expiry, or back/forward-cache scenario.

## Required local verification

- [x] Data Engine focused overview tests, existing workspace gateway tests, and MI-09 regression tests pass.
- [x] Synthetic source-rights withdrawal excludes linked cases and event totals without returning identifiers or text; stale/revision changes during history reads are also excluded.
- [x] LYNX overview projection/API tests, private-gateway tests, TypeScript check, and production build pass.
- [x] Complete relevant CHUCK and LYNX regression suites pass with fictional data; exact commands/counts below.
- [x] Wrangler dry-runs succeed for all four existing Workers without changing production configuration.
- [x] Twelve Chromium suites pass, covering denial, private-state clearing, partial/unavailable states, keyboard/mobile use, offline research and shared-shell compatibility. These are local fixtures, not a live Access pilot.
- [x] Local source-revocation, R2 head/receipt recovery, exact retry, queue duplicate/unknown-outcome and compatibility regressions pass; see `MI10-RECOVERY-DRILLS.txt`.
- [x] A bounded source-free case backup/export/import drill passes against a second disposable local R2 bucket, including tamper rejection and exact-retry identity preservation.
- [ ] Full source/graph/rights/key disaster recovery, owner-approved restore and real Worker-version rollback remain unperformed. No MI10 D1 index exists: index rebuild is not applicable to this bounded R2 implementation; index approval remains pending.
- [x] Dependency remediation: both npm and pnpm lockfile audits report zero advisories. The unnecessary shadcn CLI dependency was removed; its exact stylesheet and MIT license remain locally, with identical compiled CSS. Both lockfiles were updated and frozen installation verified with declared pnpm 12.3.4.

## Owner and live acceptance gates

- [ ] Named account/budget owner approves the target workload and reviews actual account-wide Cloudflare usage against the budget.
- [ ] Named CHUCK and LYNX maintainers approve exact source SHAs and confirm deployed-source/binding parity, including the entire shared LYNX Worker.
- [ ] Access administrator approves named reader/reviewer/contributor/operator identities and negative-scope tests.
- [ ] Source-rights reviewer approves each source and permitted reuse/retention.
- [ ] Capability and rulebook owners review factual assertions and false-positive/negative-fit cases.
- [ ] Outcome-verification owner defines independent documentary evidence and dispute handling.
- [ ] Incident, recovery, backup, and rollback owners are named; runbooks and restore drills are approved.
- [ ] Approved-data read-only pilot is separately authorized and observed.
- [ ] Any write pilot is separately authorized, replay-tested, and reviewed against immutable receipts.
- [ ] Business owner signs the acceptance record with date, exact Worker versions/source hashes, tested scope, and known limitations.

Until every applicable gate has evidence and owner sign-off, describe this work as **local development/testing only**, not deployed, live, operationally accepted, or production-ready. Step 10 implementation does not itself authorize a deployment workflow or feature-flag change.

## Earlier sandbox snapshot (2026-10-29; superseded by continuation below)

- Earlier focused Step 10 checks passed: CHUCK 29/29 and LYNX 26/26. Re-run in this continuation: CHUCK 15/15 across Overview, rights-revocation, and workspace gateway tests; LYNX 26/26 across Overview, private gateway, refresh gateway, and bounded JSON tests.
- In this continuation, the complete LYNX Node suite passed (204/204), and `npm run build` passed TypeScript and Vite production bundling. Vite emitted its existing large-chunk advisory.
- CHUCK Automation queue retry tests passed (6/6), and its `test:two-worker` regression command passed.
- Broader CHUCK Data Engine runs did not complete. Isolating an actual-workerd R2 test confirmed `connect EACCES 127.0.0.1:<ephemeral-port>` when the test worker attempted its local loopback request. The focused MI-09 run reported three failed actual-workerd R2 tests; the full run reported additional actual-workerd R2 failures and remained running for over nine minutes. Both broad test processes were stopped. This is consistent with sandbox loopback restrictions, not a demonstrated application regression; those tests remain unverified and the CHUCK full suite must not be reported as passing.
- Wrangler dry-runs were attempted for the affected Data Engine and Automation Workers but were blocked by sandbox `EPERM` while Wrangler tried to write its logs/metrics under `C:\Users\Karanbarua01\AppData\Roaming\xdg.config\.wrangler`. Do not retry until the sandbox policy permits that path.
- The browser smoke remains unverified. Playwright is not installed in these worktrees, and the integrated browser could not connect to the isolated local preview.
- No production deployment, push, merge, configuration change, or feature activation occurred.

## Initial local continuation snapshot (2026-10-29; historical)

- Source remains dirty on `codex/mi06-09-gap-completion-20261029`; CHUCK base HEAD `59f5e0d77bf4088d26adebc71e18de8ac26642f8`, LYNX base HEAD `1de5aa95fd3504da99ea2fc24a8275943d559354`. These base commits do not include the uncommitted implementation. Exact file hashes and original dirty baseline are recorded under `../MI10_VERIFICATION_20261029` relative to the Chuck repository root.
- The sandbox initially blocked Node subprocess creation (`spawn EPERM`). Narrowly reviewed command escalation allowed local subprocesses, loopback and Wrangler metadata. Isolated MI07/MI08/MI09A/MI09C actual-workerd/R2 checks then passed seven tests; a new MI10 actual-R2 recovery drill also passes. The earlier environmental failures are resolved for these commands, not silently skipped.
- Final Data Engine `node --test tests/*.test.mjs`: **351 passed, zero failed/skipped**. `npm run check` also passes the established syntax/import/two-worker/compatibility checks.
- Automation: **59 Node tests passed**, plus `npm run check` including its two-worker, collector and operator regressions. Client Intelligence: `npm run check`, including **143 tests passed**.
- Final LYNX `node --test`: **207 passed, zero failed/skipped**. `npm run build` passes TypeScript and Vite. Existing large-chunk warning remains (main JS about 1,254 kB minified / 370 kB gzip).
- **12 Chromium suites pass**: ten existing suites and two new MI10 operating/security suites. One existing 9C3 test initially failed because its queue-button selector matched manual and connected panels; it now scopes that selector to the connected panel and passes with all behavior assertions retained.
- **Four Wrangler dry-runs pass** (Data Engine, Automation, Client Intelligence, LYNX); final Data Engine rerun includes review fixes. Configuration, bindings, cron/queue declarations, dependency manifests and lockfiles remain unchanged; optional MI activation flags remain false or absent in checked-in configuration. Live values were not inspected.
- One focused independent source review found two Important defects: assessment-linked cases were incorrectly excluded by an incomplete bucket interface, and computation time preceded concurrent record updates. Both were reproduced with failing regressions and fixed. Full broader MI09C2/MI09C3 independent release review is still open; this was a focused MI10 review.
- Fresh `npm audit --json` exits 1 with **one high and three low** advisories. The high `systeminformation` issue is GHSA-3f7j-7jwc-fxfj; low findings involve deepmerge and its shadcn dependency chain. No dependency update was performed, and tooling-only reachability is not a formal risk acceptance.
- Fresh browser tests prove pagehide/pageshow, simulated visibility transition, SPA navigation/back, reload, denied read and aborted late-response clearing. They do not prove every browser/OS or a real live Access administrative revocation.
- Account-wide billing, live parity, named owners, real pilots, restore/rollback approval and business acceptance remain unknown/open. Release lifecycle: **planned / local source only**; not source_merged, deployed, live_verified or business_accepted by this continuation.

## Latest readiness continuation (2026-10-29)

- Current evidence and exact source inventory: `../READINESS_20261029/READINESS_REPORT.txt` and `SOURCE_INVENTORY.json`, relative to the Chuck repository root. Original source baseline and prior verification artifacts are preserved.
- Final Data Engine suite: **360 passed, zero failed/skipped**; syntax/import/compatibility checks pass. Final LYNX suite: **207 passed, zero failed/skipped**; TypeScript/build passes after a frozen install with pnpm **12.3.4**. The existing large-chunk warning remains.
- Both npm and pnpm audits report **zero advisories**, replacing the historical one-high/three-low result. No direct application package version was upgraded. Removing the CLI reduced the npm lockfile from 402 to 118 package entries; npm also resolved five optional WASI fallback dependency identities. Both lockfiles and the tested Windows install are retained for review.
- The exact MIT stylesheet previously imported from installed shadcn 4.22.1 is vendored with its license; no shadcn JavaScript import existed. Compiled CSS SHA256 remains `cddd64a0baa8b10688ef81d5ec4dd932cb197c8697d4b07fa5a17fbbbb2c28b8`; the main JS asset content hash is unchanged. General and both MI10 Chromium suites pass against the remediated build. Earlier ten-suite evidence remains historical; it was not silently recounted as a fresh twelve-suite run.
- Reviewed target-reservation bypass, exact batch-item receipt recovery and connected graph invalidation were fixed. Fix review caught a manual suffix-recovery deadlock; an actor-bound historical receipt plus trusted, explicitly suffix-only recovery now settles it without reentering the processor. Final manual fix was tested, not independently reviewed a third time.
- New actual-workerd/R2 approved-dispatch drill proves reserved ownership, one-item crash recovery and next-checkpoint admission without duplicate processing. The integrated restore drill preserves fictional source metadata, graph/assessment, signed rights, case/event identities, wrong-key denial and revocation suppression across independent test stores. It complements native R2 tests; it is not a real protected-backup/key-rotation or production disaster drill.
- Changed Data Engine and LYNX Wrangler dry-runs pass; unchanged Automation/Client Intelligence checks and dry-runs retain their earlier evidence. No Wrangler config, bindings, SQL schema or activation flags changed. Dependency manifests/lockfiles intentionally changed for remediation; unrelated dirty source edits are preserved.
- The project account was identified by exact Worker lookup, confirmed by checked-in LYNX account ID and the user's reply. Read-only inspection captured four active versions, expected service bindings and both queue ownership mappings. Existing strategy-pilot flags are true on the CHUCK Workers despite checked-in false values; expected read/write credential bindings are absent from inspected Data Engine/LYNX versions. No flag or credential was changed. Full source/assets/Access/cron/credential parity, billing, owner approvals, protected backup/rotation procedure, pilot and business acceptance remain open.
- CLI authentication is available, but the in-app Cloudflare dashboard session requires user sign-in. Its login page is left open for the remaining read-only dashboard checks; no browser credential was entered or requested in chat.
- Later signed-in dashboard check: Data Engine cron `0 4 * * *` and request-queue consumer batch/wait/retries/concurrency `1/1s/6/8` match source. Observed October 8–29 metered usage charges and projected metered cycle charges are $0.00 within included tiers. Fixed subscriptions/taxes and future spend are not proven by that figure; historical invoices have matching credit memos. See `../READINESS_20261029/CLOUDFLARE_DASHBOARD_CHECK_20261029.txt` relative to the Chuck root. No production change occurred; owner/live acceptance remains HOLD.
