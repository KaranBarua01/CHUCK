# Phase 2 — Authorized live acceptance runbook (one synthetic job)

**Operator approval:** user approved proceeding with the controlled test on
2026-10-09. **Historical setup note:** activation had not started when the runbook was prepared; supervised activation has since occurred. Never paste the rotated
`MI_API_TOKEN` in any GitHub repository or chat message.

## Safety design in v0.1.7

Research creation is allowed only if ALL guards succeed:

* `PHASE2_INTEL_ENABLED=true`
* `PHASE2_ACCEPTANCE_MODE=true`
* current Unix UTC time falls within at most a **420-second** activation interval
* `PHASE2_MAX_JOBS_DAILY=1`
* the request exactly matches one versioned synthetic market test
* the idempotency key is `acceptance-` followed by 32 lowercase hex characters
* authentication uses the pre-existing Cloudflare-held operator secret

All other requests remain forbidden. Even if a deployment is not reverted,
the time gate expires inside the Worker and blocks future job creation.

The user must NOT manually edit any Worker settings before the release
workflow finishes; activation is controlled by a **single separate GitHub
Actions workflow**, and a finalizer redeploys the original disabled config.
If GitHub fails or is cancelled, the code expiry provides a second safety
layer. An administrator must still verify that the dashboard flag is false
after the finalizer.

## Two-stage rollout

1. **Completed:** GitHub CI and guarded deployment validated 0.1.7; public health returned 200, and private routes rejected unauthenticated callers. The private acceptance-status needs verification with the rotated token when the operator begins the supervised test.
2. When the operator confirms PowerShell is ready, issue one special commit
   **only changing the Phase 2 acceptance workflow** to trigger the
   seven-minute window. The workflow temporarily deploys `chph2-mi-api`
   with a unique, expiring config, then finalizes by deploying the
   default disabled configuration.

No collector, analyst, Phase 1 Worker, queue, scheduled crawler or
Workers AI model is deployed or enabled in either step.

## Run script

During the active window, open the source-controlled PowerShell script:
`scripts/run-live-acceptance.ps1`

Copy its content to your own PowerShell, run it, and enter the **rotated**
operator token only at the hidden prompt. It performs exactly one synthetic
research creation then idempotency replay, conflict 409, quota 429,
state/evidence read, cancellation twice, and authenticated audit read.

**Expected operator result:** one line beginning with `PASS:` and a
synthetic `job_` ID. Share only the PASS/FAIL summary and job ID, not
the token or any screenshot containing a secret. If the seven-minute
window expires before running, no job will be created; do not work around
the expiry. A new operator-coordinated window can be arranged.

## Cleanup and verification

The GitHub workflow always attempts a final deployment with
`PHASE2_INTEL_ENABLED=false`, acceptance mode false,
start/end 0, and default daily quota 5. It then checks public health.
Any failure must be treated as a blocking incident and reported.
The application TTL still prevents new jobs after its expiration.

After the workflow ends:
* confirm no job can be created while the flag is false;
* read-only audit should show one `job_planned` and one
  `job_cancel_requested` event for the synthetic job;
* the synthetic job stays cancelled in D1 for audit history;
* document/evidence/observation counts should not increase;
* the collector and analyst remain inactive.

This runbook concerns **only the dedicated Phase 2 D1** and a synthetic
planned-only job. Do not touch either frozen Phase 1 Worker or database.

## 2026-10-09 operator execution result

One supervised activation of the v0.1.7 API admitted a valid synthetic job,
and the user supplied a final `PASS:` line covering the documented test
sequence. Created job: `job_95c654b2-9729-4c6a-b042-af0adc27bfef`;
final job state `cancelled`. The user did not expose the bearer secret.
The GitHub run https://github.com/KaranBarua01/CHUCK/actions/runs/37919353760 later completed successfully and its
rollback plus final health steps passed. The restored Cloudflare Worker
version ID is `a06ca485-8d6b-4625-ac58-33038b6db2a3`. A final private acceptance-status check
remains available but is not independently confirmed by this log.
