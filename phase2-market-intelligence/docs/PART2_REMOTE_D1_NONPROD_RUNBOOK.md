# Part 2 Build 06B.3D — One-Off Nonproduction Remote D1 Test

**Scope authorized:** One new independent NONPRODUCTION D1 database,
with a temporary restricted test Worker only if necessary.
**Chosen implementation:** No Worker deployment is needed. Run the
test Worker on localhost with Cloudflare remote D1 bindings.
**Remote run status: PASSED on 2026-10-12 (operator-provided
terminal evidence).** Wrangler 4.149.0 successfully executed the
isolated remote D1 quota test: exactly 1 of 8 same-slot competing
requests accepted and 7 rejected; additional quota/replay/revocation
assertions passed. **Test database deletion: VERIFIED COMPLETE.**
No Cloudflare account connector exists in this chat.
**Source-only CI accepted:** [GitHub Actions run 38277910597](https://github.com/KaranBarua01/CHUCK/actions/runs/38277910597).
**Current Part 2 estimate:** 65% (overall Phase 2 ~55%);
this is not production collection approval.

## Why this approach

Cloudflare remote bindings let a locally running Worker access a real
remote D1 database without publishing the Worker. The local test
Worker already passed the quota test with local D1. This controlled
test changes only the database side to a new remote D1 instance.

Worker: tests/worker/localD1QuotaProof.js
Runner: tests/local-d1-worker-proof.mjs

The Worker accepts only http://127.0.0.1:8789, with a local-only
environment guard, and only fictional source IDs. It does not fetch
external websites or perform any AI inference.

## Absolute boundaries

- The existing chph2-mi-db and all Phase 1 resources are forbidden.
- Only ONE newly created remote D1 database with the dedicated
  chmi-ph2-remote-proof-YYYYMMDD-XXXXXX naming prefix.
- Worker runs on local 127.0.0.1; no Cloudflare deployment, route,
  workers.dev URL, public test endpoint, queue, scheduled job or tunnel.
- Never commit Cloudflare API tokens, credentials or generated config.
- No actual RSS publisher source or HTTP request is permitted.
- Never change production Worker Wrangler bindings or D1 schema.
- This test may produce Cloudflare operations and costs; the desired
  $5 monthly target is NOT a verified account spending cap.
- New remote resources need prompt deletion after the single test.

## Operator preflight: authenticated Cloudflare session

Use a machine with Node.js 22+, Bash, curl and Wrangler 4.68.0.
Authenticate using an existing Wrangler OAuth login (`npx --yes
wrangler@4.68.0 whoami`), or an optional properly scoped Cloudflare
API token. Cloudflare checks the `CLOUDFLARE_API_TOKEN` environment
variable before saved OAuth credentials. An INVALID exported token
prevents your valid OAuth session from being used.

1. Verify Cloudflare account and current use/billing in the dashboard.
2. Check the authenticated session with `npx --yes wrangler@4.68.0
   whoami`. If you have a working Wrangler OAuth login, do NOT set
   `CLOUDFLARE_API_TOKEN`. If a previously exported token was rejected
   with errors 9109/10000, run `unset CLOUDFLARE_API_TOKEN` in the SAME
   Git Bash session, then verify `whoami` and read-only `d1 info` again.
   A valid scoped API token is an alternative, not a requirement.
   Never post tokens to GitHub, chat or command-line arguments.
3. Choose an exact test-only database name, e.g.:

    chmi-ph2-remote-proof-20261012-a1b2c3

4. Create that ONE new database in the selected Cloudflare account,
   either from the dashboard or using:

    npx --yes wrangler@4.68.0 d1 create chmi-ph2-remote-proof-20261012-a1b2c3

5. Copy the resulting new D1 UUID from the dashboard/CLI output.
   Do not use the pre-existing production D1 UUID.

## Run one restricted test

From the phase2-market-intelligence directory, configure environment
variables. Use actual confirmed account ID, new test name and UUID,
not the example database name shown above.

    export CLOUDFLARE_ACCOUNT_ID=your_cloudflare_account_id
    export CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID=your_cloudflare_account_id
    export CHUCK_PROBE_DB_NAME=your_new_test_db_name
    export CHUCK_PROBE_DB_ID=your_new_test_db_uuid
    export CHUCK_REMOTE_TEST_CONFIRM=I_APPROVE_ONE_REMOTE_D1_PROBE
    bash scripts/run-remote-d1-proof.sh

Authentication may come from the existing Wrangler OAuth session when
`CLOUDFLARE_API_TOKEN` is UNSET. If using an explicit API token, it must
be valid and scoped to the intended Cloudflare account. Do not paste
credentials into shell history or the repository. Errors 10000/9109
mean authentication failed; STOP, unset the invalid override and
verify `whoami` + `d1 info` BEFORE considering a new test invocation.

The script checks the account, production bindings, DB name and
new D1 UUID BEFORE applying any SQL. It also verifies the remote
database has no Chuck tables. If any check fails, it aborts.

After the three migrations have been applied to the isolated D1,
it starts the Worker locally. Its sole D1 binding has remote:true.
Do NOT supply --local to this development command: Cloudflare
documents that doing so disables remote bindings and silently changes
the meaning of the test.

The runner seeds fictional sources and executes bounded quota tests:
same-second collisions, token replay, daily caps, cross-day clock,
revocation and eight simultaneously competing requests. This is a
small fixed test, not a crawler or a load-testing service.

Expected proof: exactly ONE of eight requests for the same source
slot succeeds; the other seven reject, and counters reflect only
permitted reservations. Investigate unexpected 5xx/errors rather
than retrying unboundedly.

## Cleanup promptly

After inspecting the result, set an additional one-time cleanup gate:

    export CHUCK_REMOTE_CLEANUP_CONFIRM=DELETE_THIS_NONPRODUCTION_D1
    bash scripts/cleanup-remote-d1-proof.sh

This verifies the same account and exact test name/UUID again, then
issues a Wrangler delete ONLY for that test DB. Verify deletion in
the Cloudflare dashboard. If the remote run fails, the DB may remain:
inspect and delete using the guarded cleanup script.

The scripts do not run themselves through CI and do not schedule
remote cleanup. They leave no deployed Worker to remove.

## What a successful test will and will not prove

A passing one-shot remote test provides evidence that this specific
D1 binding and transaction logic handles the tested quota races
against Cloudflare's remote D1 service.

It does NOT approve real publisher machine access or robots.txt,
secure actual Cloudflare outbound fetching, build production-safe
RSS parsing, apply real production migrations, or establish a hard
Cloudflare billing cap. Those gates remain OPEN.

## References

- https://developers.cloudflare.com/workers/local-development/
- https://developers.cloudflare.com/changelog/post/2025-09-16-remote-bindings-ga/
- https://developers.cloudflare.com/d1/wrangler-commands/
- https://developers.cloudflare.com/workers/wrangler/commands/workers/

## Current acceptance

Source-only code and guards: GitHub CI must pass.
Real remote D1 creation, concurrency run and cleanup: PENDING.
Progress: Part 2 62% / overall Phase 2 about 54%.

## Accepted preparation / outstanding remote proof

Code commit 431a7fd3d5090fd68777480ac470a59ec6eb7852 passed the GitHub source-only workflow. The real remote database creation, verification, race test, cleanup and resulting Cloudflare billability evidence are **NOT DONE**. No public Worker was created. Part 2 remains **62%** until the separately authorized real test has actually been completed.


## Operator incident: migrations complete, Worker preview could not start

2026-10-12: The test database was created in APAC under the intended
separate Cloudflare account. Three Wrangler D1 --remote schema imports
completed. The operator's next read-only d1 info returned 14 tables,
172032 bytes, 3 write queries (24h), and 50 written rows.
No fictional source or request-reservation results were reported.

The test-only Wrangler dev recognized the remote binding but failed:

    Could not create remote preview session on your account.
    Failed to start the remote proxy session.

This is a Workers preview/proxy failure, NOT a schema import failure.
It does not prove whether D1 remote quotas are safe. Remote concurrency
remains UNTESTED; Part 2 remains **62%**.

### Diagnose without changing production

- Review the selected account's Workers & Pages workers.dev subdomain
  initialization and applicable Cloudflare Access protection for
  previews and workers.dev. Do NOT disable existing security controls
  or change production routes just to run this test.
- A Workers Preview configuration problem can also cause this error;
  the cause on this particular account has not been proven.
- Escalate the relevant redacted Wrangler diagnostics to Cloudflare
  if preview sessions remain unavailable.
- The isolated database can be preserved temporarily for one safe
  continuation, or deleted via the guarded operator-only cleanup.

Cloudflare docs: https://developers.cloudflare.com/workers/local-development/
and https://developers.cloudflare.com/workers/configuration/cloudflare-access/

### Resume the migrated D1 (do not rerun the original migrations)

After preview service is available and this script has passed CI,
from the same Git Bash session, verify credentials, expected account,
remote test database UUID and a clean checkout. With the saved
Wrangler OAuth login, run:

    unset CLOUDFLARE_API_TOKEN
    git pull --ff-only origin phase2/market-intelligence-collection
    bash scripts/resume-remote-d1-proof.sh

The resume-only script validates exact account and test DB UUID,
the expected 14 migrated chmi_ tables, and ZERO rows in EVERY
one. All tests are read-only until the local Worker is ready.
If any table is missing, additional, malformed, or contains data,
the script aborts; it does not delete or reset anything.
It NEVER runs migrations, creates D1 resources, deploys a Worker,
or accesses a real publisher. A failed preview session does not
change the existing schema. If it starts successfully, the fixed
fictional quota test is executed once.

Do not blindly rerun if the test gets past startup and fails partway,
because fictional records may already be stored. Review logs first.
Use the separately guarded cleanup script to delete the isolated
test D1 after acceptance, and verify the resource is removed.

**Status:** Source-only resume proof pending acceptance; actual
remote D1 concurrency and cleanup still pending.

## Build 06B.3D read-only Worker binding gate and preview triage

Before the fictional source seeding begins, the resume-only script now
requires /fixture/status to execute four read-only D1 SELECTs through
the actual Worker binding and report four exact numeric zero counters.
A healthy /fixture/health HTTP listener alone is insufficient.
Any non-200, missing field, nonzero counter or malformed JSON aborts
BEFORE synthetic writes. All original remote D1 migrations are preserved.

The operator-only script classifies local Wrangler logs into fixed
safe messages without printing credential-bearing raw output:

- CLOUDFLARE_ACCESS_CHALLENGE: review Access authentication on the
  workers.dev / preview hostname, without disabling account protections.
- INVALID_WORKERS_PREVIEW_CONFIGURATION (e.g. code 1031): review account
  preview initialization and use sanitized error/Ray IDs for support.
- WRANGLER_AUTHENTICATION_ERROR: check Wrangler OAuth/account selection.
- REMOTE_PROXY_SESSION_UNAVAILABLE: inspect account workers.dev and
  preview setup; gather safely redacted Wrangler debug details.

Cloudflare workers-sdk issues 10773 and 16010 describe different
underlying failures with a similar outer preview-session error.
Neither diagnosis has been confirmed for THIS account. Do not change
workers.dev or Access settings blindly, and do not substitute --local
or the full migration runner to bypass the failure.

When the account preview issue is corrected, run ONLY the guarded
resume script from the original authenticated machine and selected
test account. The remote concurrency proof remains operator-run, not CI.
Remote test unverified: Part 2 62%, overall Phase 2 approximately 54%.

References:
- https://github.com/cloudflare/workers-sdk/issues/10773
- https://github.com/cloudflare/workers-sdk/issues/16010
- https://developers.cloudflare.com/workers/local-development/

## Preview debug banner accidentally prefixed Wrangler JSON (recovery)

If WRANGLER_LOG=debug and WRANGLER_LOG_PATH are set for the whole
resume-only command, Wrangler 4.68.0 can print a human-readable
"Writing logs to ..." banner to stdout before --json output. An
earlier run stopped at JSON.parse during D1 list with this error
before performing any synthetic writes. This is NOT a database
migration or Cloudflare proxy result.

The guarded resume script now scopes OFF Wrangler debug/file logging
only inside each of its THREE read-only machine-JSON Wrangler CLI
calls. It leaves those variables untouched for the later 'wrangler dev'
preview process, so a configured debug log can still capture the
remote proxy error. No migrations, deployments or production changes.

From the existing, authenticated Git Bash session with the correct
test-only account/name/UUID/confirmation environment variables:

    git pull --ff-only origin phase2/market-intelligence-collection
    WRANGLER_LOG=debug WRANGLER_LOG_SANITIZE=true \
      WRANGLER_LOG_PATH="$HOME/chuck-preview-debug.log" \
      bash scripts/resume-remote-d1-proof.sh

If the preview still fails, classify its local log without sharing
the raw file (may contain account identifiers or tokens):

    node scripts/remote-preview-diagnose.mjs "$HOME/chuck-preview-debug.log"

If the preview DOES start, the scripted read-only Worker D1 check
will be followed by the already-authorized one-time fictional
concurrency run. Do not rerun if any test writes occur; inspect and
clean up the existing test-only D1 using the guarded procedure.

Status unchanged until the real remote test completes:
Part 2 62%; overall Phase 2 approximately 54%.


## Read an existing preview debug log without contacting Cloudflare

After GitHub CI accepts the safe-telemetry update, operators can
analyze a previously captured Wrangler debug log with NO remote probe:

    git pull --ff-only origin phase2/market-intelligence-collection
    node scripts/remote-preview-diagnose.mjs \
      "$HOME/chuck-preview-debug-v2.log"

It outputs ONLY fixed diagnosis labels, an allowlisted error-code set,
the preview endpoint type (without URL or account ID), observed
HTTP failure statuses, whether an HTML response is indicated, and
up to three strictly validated Cloudflare Ray IDs. It does NOT print
the original log, authorization headers, arbitrary URLs, account
IDs or tokens. These observations can help distinguish error 1031,
Access challenges, backend HTTP failures, and an otherwise generic
remote preview error. If detailed evidence remains unavailable,
escalate a carefully redacted log privately to Cloudflare support.
Do NOT upload the raw log to a public GitHub issue or chat.

This offline analysis does not rerun the concurrency test. Production
configuration and migrated test D1 are unchanged. The remote proof
remains pending at Part 2 62% / overall Phase 2 ~54%.

## Latest Wrangler preview-only diagnostic — no concurrency writes

The initial resume-only validation demonstrated exact D1 identity,
all 14 migrated tables and zero fictional rows. Wrangler 4.68.0
repeatedly failed to start the Cloudflare remote preview/proxy.
The sanitized debug output showed SUBDOMAIN_EDGE_PREVIEW but did
not expose a specific HTTP error, Ray ID or Cloudflare error code.
That does not establish the root cause.

A narrowly scoped `CHUCK_PREVIEW_ONLY=1` mode now uses current
`wrangler@latest` **only** to attempt local Worker remote-binding
initialization. It retains every original database identity/schema/
empty-data gate, then requires read-only /fixture/status SQL through
the remote D1 binding. If successful it exits BEFORE fixture seeding,
quota requests, or the eight-request concurrency runner.
No D1 migrations, Worker deployment, public routes, real publishers,
or AI are involved. Normal quota-testing mode stays pinned to 4.68.0.

From the same authenticated Git Bash session, with the original
correct account ID, nonproduction database name/UUID and confirmation
exports still present:

    git pull --ff-only origin phase2/market-intelligence-collection
    CHUCK_PREVIEW_ONLY=1 bash scripts/resume-remote-d1-proof.sh

Optionally set Wrangler debug/log-path variables (as previously
documented) to gather more diagnostic evidence locally; never paste
or publish raw logs. Exit means one of:

- PASS latest Wrangler preview AND read-only D1: newer Wrangler
  can connect; concurrency is still UNTESTED. Resume the separate
  operator-authorized full proof only after checking the intended
  Wrangler version and state, or fix the pinned-version mismatch.
- STOP remote proxy session unavailable: a newer Wrangler alone did
  not solve the issue. Escalate sanitized evidence to Cloudflare.
- STOP schema/empty check: do not reset or reapply migrations; inspect.

For users with a $5/month target, remember read-only remote D1
operations can still count toward service usage; this is one
bounded diagnostic attempt, not an automatic retry loop.
Part 2 remains 62%; overall Phase 2 ~54% until the concurrency
test passes and its counters/cleanup are reviewed.

## 2026-10-12: preview-only REMOTE D1 SQL succeeded with Wrangler 4.149.0

**Actual operator terminal evidence**: the existing nonproduction D1
again passed exact account/name/UUID matching, 14 migrated tables and
zero synthetic rows. Wrangler 4.149.0 started the loopback Worker with
remote:true and /fixture/status successfully queried the four quota
counters from real remote D1 (all numeric zero). No writes were seeded.
This resolves the preview-connectivity blocker on the tested machine
and Wrangler version, NOT the remote concurrency proof.

The guarded resume script now pins the Worker preview to **4.149.0
for BOTH no-write and one-time write-enabled modes**. Existing
wrangler 4.68.0 machine-readable identity/schema checks are retained.
The separate fictional runner now labels its remote results correctly
and requires the original operator confirmation in remote mode.
Source-only CI must pass before continuing.

From the original authenticated Git Bash session, verify the saved
OAuth account and the same test database environment variables. Do
not set a raw API token. Once the source-only CI succeeds:

    git pull --ff-only origin phase2/market-intelligence-collection
    unset CLOUDFLARE_API_TOKEN
    CHUCK_PREVIEW_ONLY=0 bash scripts/resume-remote-d1-proof.sh

This is the **ONE-TIME fictional remote D1 write test**, NOT a preview-
only probe. It will seed two fictional sources, run quota/replay/
revocation checks and eight competing reservations using D1 batch
transactions. Expect exactly 1 accepted and 7 rejected. Read-only
identity, 14-table/zero-row and Worker-status gates MUST pass before
any test writes. If it fails after seeding, do NOT blindly retry; the
database will no longer be empty. Inspect and report terminal output.
The separate guarded cleanup script is destructive and must only be
used after confirming the result and exact test-only database identity.
Never rerun migrations, deploy a Worker or call a publisher. The $5
Cloudflare goal is not a billing-enforced account limit.

**Acceptance status:** Worker preview and remote SELECTs VERIFIED.
Eight-request remote D1 concurrency still PENDING; Part 2 62%,
overall Phase 2 approximately 54%.

## Accepted remote quota proof — 2026-10-12

**Evidence:** The operator executed
`CHUCK_PREVIEW_ONLY=0 bash scripts/resume-remote-d1-proof.sh`
against the existing, schema-migrated nonproduction D1.
The resume preflight again passed exact database name/UUID,
all 14 `chmi_` tables and empty fictional rows. The test
Worker on Wrangler **4.149.0** passed a remote:true D1 read gate.
The full fictional driver completed quota, replay, caps, revocation
and the eight-way same-slot race with **one accepted and seven
rejected**. Four quota counters were asserted as
`global=4,source=4,reservations=4,clocks=2`.

**Do not rerun the one-time test.** Its fictional writes have
populated the isolated D1. Do not rerun the original migrations.

**Operator-only cleanup still needed** after capturing evidence.
In the SAME authenticated Git Bash session (with the exact five
test-only identity/confirmation exports from the passing run),
verify the nonproduction identity in `d1 info`, then run:

    unset CLOUDFLARE_API_TOKEN
    export CHUCK_REMOTE_CLEANUP_CONFIRM=DELETE_THIS_NONPRODUCTION_D1
    bash scripts/cleanup-remote-d1-proof.sh

This deletes the **entire test-only D1 database**, including
its fictional rows and schema; deletion is irreversible. The
guard rejects unknown account/name/UUID and the known
production database binding. Do not run it if the environment
is not verified or if the database must be preserved.

After cleanup, run:

    npx --yes wrangler@4.68.0 d1 list --json

and confirm only the test database named
`chmi-ph2-remote-proof-20261012-a1b2c3` is absent.
All production databases must remain. Record observed deletion
separately; source code cannot prove cleanup on behalf of
the operator. This remote quota proof does not approve
publisher fetching, live deployments, AI, or a hard $5 cost cap.

**Acceptance:** Remote quota concurrency PASS; cleanup PENDING;
Part 2 65% / overall Phase 2 ~55% subjective estimates.

### Build 06B.3D — Test database cleanup VERIFIED and milestone CLOSED

**2026-10-12 operator CLI evidence:** Wrangler 4.68.0
`d1 info chmi-ph2-remote-proof-20261012-a1b2c3`
confirmed the exact previously tested nonproduction database,
UUID `e43ee519-2fba-43e1-88d1-5fc494e4c768`, 14 tables, with 52 write queries
and 137 rows written in the last 24 hours (includes the earlier
three schema imports and the synthetic concurrency fixture).
The guarded `cleanup-remote-d1-proof.sh` passed its explicit
account/name/UUID identity gate and Wrangler reported
`Deleted 'chmi-ph2-remote-proof-20261012-a1b2c3' successfully.`
A subsequent read-only `wrangler d1 list --json` showed that the
test database was **absent**, while `chph2-mi-db`,
`chuck-intel-db` and the other existing Cloudflare D1 databases
remained listed. This supports successful cleanup of the
test resource; no user production database was deleted.

**Build 06B.3D acceptance: CLOSED.** Remote:true binding and
8-way concurrency passed, fictional writes completed, and
test-only D1 removal verified. No remaining infrastructure step
is required for this build. Never recreate the deleted test
database just to rerun this proof.

**Next priority:** ship a first useful market-intelligence output,
starting with explicitly reviewed permitted sources, bounded
collection, evidence metadata and a reproducible report.
Do not activate real crawling, production D1 writes or
LLM spending without a separate go-live review. Progress
estimate remains **Part 2 65% / overall Phase 2 ~55%** because
cleanup completes the accepted test, not the collection pipeline.
