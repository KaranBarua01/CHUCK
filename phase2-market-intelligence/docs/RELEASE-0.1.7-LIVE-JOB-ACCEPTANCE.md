# Chuck Phase 2 — v0.1.7 Live Synthetic Job Acceptance

**Date:** 2026-10-09 (UTC/local). **Scope:** one synthetic job in Phase 2's dedicated `chph2-mi-db`.

## Evidence and provenance

- User authorized the supervised one-job production D1 acceptance.
- Activation workflow: https://github.com/KaranBarua01/CHUCK/actions/runs/37919353760
- Tested deployed Worker: `chph2-mi-api` v0.1.7.
- Source: user-submitted PowerShell console result from the repository's `scripts/run-live-acceptance.ps1`.
- The private rotated operator token was entered through masked PowerShell input and not copied into this report.
- Synthetic job ID: `job_95c654b2-9729-4c6a-b042-af0adc27bfef`.
- PowerShell output (short nonsecret line): `PASS: authenticated D1; one planned-only job; replay; conflict; one-job quota; reads; cancel; audit.`
- Final returned synthetic job state: `cancelled`.

## Operator-tested assertions

| Test | Expected | Operator result |
| --- | --- | --- |
| Authenticated D1 readiness | 200, ready and eight expected tables | Passed |
| Create exact synthetic planned job | 201, no collector/AI in generated plan | Passed |
| Same idempotency key and same request | 200, same job ID, reused=true | Passed |
| Same key, different synthetic question | 409 | Passed |
| Different key after one new daily job | 429 | Passed |
| Read own job and evidence | 200, planned, zero job evidence | Passed |
| Cancel and cancel retry | 200, cancelled, no repeat audit | Passed |
| Read own audit events | one `job_planned`, one `job_cancel_requested` | Passed |

This supports the API's single-operator synthetic-job creation, retrieval,
cancellation, idempotency and audit behavior against live D1.

**Important limits:** This was a single job, not a concurrent stress test or
multi-user security test. The script did not directly inspect all database
table constraints or compare independent database baselines. An empty job
evidence response does not alone prove all database document/observation
tables were unchanged.

## Rollback checkpoint — VERIFIED

The seven-minute guarded GitHub workflow completed successfully on 2026-10-09
at 10:51:08 UTC: https://github.com/KaranBarua01/CHUCK/actions/runs/37919353760.

GitHub Actions reported these individual steps completed with `success`:

* `Maintain short operator window`.
* `Always restore disabled Phase 2 API configuration`.
* `Final read-only public health check`.

The rollback deployment ran the source-controlled default Wrangler config
with `PHASE2_INTEL_ENABLED=false`, `PHASE2_ACCEPTANCE_MODE=false`,
`PHASE2_ACCEPTANCE_START_EPOCH=0`,
`PHASE2_ACCEPTANCE_END_EPOCH=0`, and
`PHASE2_MAX_JOBS_DAILY=5`. The final Cloudflare Worker version ID recorded
by Wrangler is `a06ca485-8d6b-4625-ac58-33038b6db2a3`. GitHub reported the final API health check
passing. All 49 source tests passed, with zero failures.

## Post-rollback authenticated API acceptance status — USER CONFIRMED

The user reran the private `GET /v1/system/acceptance-status` PowerShell
check on the restored API. They confirmed the exact expected JSON:
`{"acceptance":{"active":false,"expiresAt":null}}`.
No token was shared. This establishes the API reports its acceptance window
closed; it is **user-confirmed live evidence**, not a machine-captured API
trace in GitHub Actions.

**Verification scope:** GitHub confirmed the disabled config redeploy and public health; the user separately confirmed the authenticated acceptance-status endpoint returned `active=false`. The application also has a hard seven-minute expiry.

## Remaining release gates

* The post-rollback authenticated acceptance-status was user-confirmed inactive, and the independent manual D1 Console one-SELECT inspection subsequently passed. See the dated results below.
* Further signed requester identity / LYNX and independent reviewer design.
* Source approval storage, provenance capture lifecycle, cost controls,
  and final documented Part 1 handoff. Part 2/3 crawling and AI remain off.

This record does not modify Phase 1, enable collection, provision APIs, or
authorize a new test.

## Independent D1 audit follow-up

On 2026-10-09 the operator confirmed private `acceptance.active=false`,
`expiresAt=null` after the successful restore. A separate read-only D1
audit workflow was attempted:
https://github.com/KaranBarua01/CHUCK/actions/runs/37922700436.
Its source safety gate and 51 tests passed, but remote Wrangler D1 execution
exited 1 without a detailed error in logs. **Independent D1 row counts are
still unverified.** See `docs/D1_READONLY_INSPECTION.md` for a one-SELECT
Cloudflare D1 Console fallback that requires no feature enablement.

## Manual D1 acceptance completed — 2026-10-09

The operator supplied a one-row screenshot from Cloudflare D1 Console,
executing the bounded SELECT in `db/queries/0001_live_acceptance_readonly.sql`.
The row matched `job_95c654b2-9729-4c6a-b042-af0adc27bfef`, `phase2-operator`, `cancelled`,
`cancel_requested=1`, `synthetic_jobs=1`, `all_jobs=1`,
`audit_events=2`, `planning_audits=1`, and
`cancellation_audits=1`. The six document/evidence/observation
counts (job-scoped and database-wide) were zero; `approved_sources=0`
and `daily_jobs_allowed=1`.

**Result: manual D1 inspection PASS.** This closes the manually verified
single-operator synthetic-job database-accounting checkpoint. It does
not retroactively turn the failed automated Wrangler run into a pass.
No Cloudflare production settings or Phase 1 code were changed.
See `docs/D1_READONLY_INSPECTION.md`.

The previously documented optional post-rollback private status check was
also user-confirmed (`active=false`, `expiresAt=null`).

### Remaining scope limitations

The narrow v0.1.7 acceptance is *not* a multi-user production release.
Signed requester identity for LYNX, genuine reviewer permissions, full D1
schema-constraint testing, publisher approval storage, safe collector fetch
adapters, and budget-enforced Workers AI remain future release gates.
No crawling, inference, or automatic market thesis publication is approved.
