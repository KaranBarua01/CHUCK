# MI-01 — Run CHUCK intelligence tests entirely from GitHub Actions

Status: GitHub-backed testing; not evidence of a live Fives pilot until an authorized manual Actions run succeeds.

## What runs automatically

Existing Chuck CI runs the source contract, extractor, Data Engine, Automation Worker, relevant integration tests and Wrangler dry-run on push/PR.
The MI-01 Bremer Pilot Runner workflow runs node syntax checks and mocked boundary tests on relevant PRs and main pushes.
These tests require no GitHub secret and do not contact Cloudflare.

## One-time GitHub setup for LIVE testing

GitHub repository: KaranBarua01/CHUCK (must stay private).
Open Settings -> Environments -> New environment, name exactly:

    chuck-mi-01-live-pilot

Add an environment secret named:

    CHUCK_INTEL_ADMIN_TOKEN

Use the existing CHUCK intelligence ADMIN token stored securely outside ChatGPT. Paste its value only into GitHub's secret field, NEVER into an issue, PR, chat or workflow input. Configure environment required reviewers if the GitHub plan supports it. A repository-level Actions secret with the same name also works if environment secrets are unavailable, but is less narrowly scoped.

The operator authentication secret is distinct from Cloudflare API deploy credentials. Do not replace CLOUDFLARE_API_TOKEN with it.

## Run tests from the GitHub website

Navigate to Actions -> MI-01 Bremer Pilot Runner -> Run workflow.
Select branch main only. The workflow is owner-only, guarded and cannot run live on a PR. For the single approved Fives archival validation only, the repository owner may also trigger the exact issue #5 command `/mi-01 fives archive-full ARCHIVE_AND_RUN`. The issue-comment workflow verifies the repository is private, comment author is OWNER, issue number is #5, branch is main and text exactly matches; it does not accept arbitrary code, tokens or other commands.

Inputs:

| run_mode | meeting | confirmation | Effect |
| --- | --- | --- | --- |
| offline | either | NONE | Mocked tests only; default, no secret |
| preflight | dynamis or fives | READ_ONLY | Check private processor readiness and fresh approved source hash; NO writes |
| process | dynamis or fives | RUN_ONE_MEETING | Existing archived meeting -> deterministic intelligence -> connected graph; derived R2 writes |
| full | dynamis or fives | RUN_ONE_MEETING | All of process, plus strategic assessment and read-back; previously archived meeting REQUIRED |
| archive-full | dynamis or fives | ARCHIVE_AND_RUN | Explicitly archive exactly ONE approved Bremer Circleback thread (hash-pinned R2+D1 write), then process, graph, assessment and read-back |

Hardcoded allowlisted roots:
- dynamis: 1792512642.852499 (already archived and successfully manually processed previously)
- fives: 1792077475.664159 (substantive meeting; its D1/R2 archival state is NOT yet verified)

A source preview is not proof it is archived. If Fives is not yet in the private archive, full will fail securely; choose archive-full only after authorizing the ONE-source archival operation.

CAUTION: A newly archived or edited source may invalidate existing Connected/Strategic CURRENT pointers so they cannot cite an obsolete dataset. Historical immutable evidence and audit runs are preserved where authorized. The new graph then becomes current. Do not run archive-full if this current-pointer replacement is not approved.

## Cloudflare feature gates

Before process/full/archive-full, confirm existing automatic ingestion remains disabled:
- CHUCK_INTEL_ENABLED=false on both Workers
- CHUCK_CB_EVIDENCE_ENABLED=false on both Workers
- CHUCK_INTEL_PROCESS_ENABLED=false on Data Engine

For full/archive-full, the separate MANUAL strategy gate must be true on BOTH Automation and Data Engine:

    CHUCK_STRATEGY_PILOT_ENABLED=true

These are existing flags. GitHub does NOT toggle flags or deploy Workers, and stops if the Cloudflare worker rejects an unsafe request. After testing, return CHUCK_STRATEGY_PILOT_ENABLED to false on both Workers, leaving global ingestion disabled.

## Security, budget and interpretation

- Manual live runs only, either manually dispatched or via exact private owner command on control issue #5; no live tests on push, PR, schedule or cron.
- Owner-only workflow_dispatch, private repository and main branch guard, typed write confirmation and serialized live job.
- The runner receives the secret via the ephemeral Actions environment and never prints it.
- It reports only verified digests, IDs, coverage, processing status, assessment count and ruleset version, not raw meeting contents. No meeting artifact upload.
- Nothing creates new Workers, databases, D1 tables, R2 buckets, queues or LLM/API calls.
- Cloudflare request, storage and CI minute costs still accrue within applicable plans. The approximate $5 Cloudflare target has not been verified from billing.
- Zero assessments for the Dynamis no-show is expected but does not prove opportunity extraction. Fives should be reviewed for actual manufacturing demands, specific fit, blocked fit, unconfirmed quantities, and human follow-up gates.
- A successful live workflow proves the pipeline and pointer consistency. A human reviewer must still check individual evidence-linked claims and relevance.

## Where to review results

Open the completed Actions run -> MI-01 manual live Bremer pilot -> Step Summary or the sanitized log. Do not share the admin secret. Report successful published graphHash, reportHash, source line coverage, and assessmentCount.
