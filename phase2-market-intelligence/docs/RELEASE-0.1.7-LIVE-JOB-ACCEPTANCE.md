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

## Rollback checkpoint

**At first recording:** GitHub run `37919353760` remained **in progress**
during its bounded hold. The `Always restore disabled Phase 2 API configuration`
and final health steps had not yet completed. **Do not mark rollback verified
until GitHub reports those two steps successful.**

When verified, update this section with the final deployed Worker version
ID and GitHub completed/success evidence. The code also enforces seven-minute
expiration even when the temporary config has not yet been restored.

## Remaining release gates

* Independently verify disabled acceptance mode and research creation after
  the runner restoration; do not re-open a test window unnecessarily.
* Optional read-only Phase 2 D1 integrity/accounting checks using scoped SQL:
  exactly one synthetic job for the recorded ID, state cancelled; audit records;
  no unexpected evidence, documents or observations caused by the test.
* Further signed requester identity / LYNX and independent reviewer design.
* Source approval storage, provenance capture lifecycle, cost controls,
  and final documented Part 1 handoff. Part 2/3 crawling and AI remain off.

This record does not modify Phase 1, enable collection, provision APIs, or
authorize a new test.
