# Chuck Phase 2 — Independent Market Intelligence

## Latest — exact Cloudflare Store ID binding candidate (2026-10-16)

**Source-only, no Cloudflare configuration changed.** Operator supplied nonsecret Store ID `a05650eba4c74e8588cbd8d1bb162fd8` and confirmed its `workers` scope (account metadata and Census key unverified independently). New [review-only JSON](docs/PART2_BUILD_12A_CLOUDFLARE_BINDING_REVIEW.json) contains the exact proposed `CENSUS_CBP_API_KEY` Secrets Store binding for disabled `chph2-mi-collector`. Source `9bd01d18298a71fe0526587c76a837378d115629` passed [671/671 source tests, local D1 and Worker dry runs](https://github.com/KaranBarua01/CHUCK/actions/runs/38924594345). Existing actual Collector Wrangler config and 404 handler remain unchanged; no binding, version save, deployment, Census GET, production D1 or spend. Next requires separate operator approval for inactive Worker version and then separate permission for one Census API request. BUILD_12A live pilot open; Phase 2 ~55%.


## Latest BUILD_12A checkpoint — Cloudflare secret binding preview (2026-10-16)

**SOURCE-ONLY READINESS PASS; LIVE CENSUS GET AND CLOUDFLARE BINDING DISABLED.**
The operator reported saving a Census API key in Cloudflare Secrets Store; account metadata/scope/key were not verified. A strict nonexecuting `shared/cbp23CloudflareSecretBinding.js`, CLI and six tests provide a future `CENSUS_CBP_API_KEY` binding descriptor for `chph2-mi-collector` without modifying its configuration/404 handler/production D1. [CI 38921303846](https://github.com/KaranBarua01/CHUCK/actions/runs/38921303846) passed **666/666 tests** and Worker dry runs. No Cloudflare binding, version, deployment, data GET, paid resource or LYNX integration. Read [runbook](docs/PART2_BUILD_12A_CLOUDFLARE_SECRET_HANDOFF.md). Operator must confirm secret name, Workers scope and nonsecret Store ID; separate approval needed before binding or a real request. Progress stays ~55%.

## Approved product target — BUILD_12 USA-Wide Market Intelligence MVP (2026-10-16)

**Roadmap approved; data collection and production remain gated.** BUILD_12 now aims for **national cross-industry evidence screening**, with the 50 states and DC as the initial state-level coverage target and official U.S. baseline where published. Selected broad NAICS sectors are screened first; counties and detailed industries are only investigated on demand. 12A remains the narrow Ohio FIPS 39/2017 NAICS 332710 Census one-request source pilot. 12B national source coverage, 12C isolated evidence index, 12D independent BLS evidence, 12E deterministic signal screening, 12F one traceable national report. See [approved BUILD_12 roadmap](docs/PART2_BUILD_12_NATIONWIDE_MVP_ROADMAP.md) and [machine-readable plan](docs/PART2_BUILD_12_NATIONWIDE_MVP_ROADMAP.json).

**No new publisher requests, API keys, credentials, Cloudflare deployment or resource spend were authorized by this roadmap approval.** Full evidence acceptance requires authentic publisher captures, a 51-jurisdiction coverage audit and independent source corroboration; old single-year CBP data alone does not establish a 2026 trend. Target Cloudflare cost remains ~$5/month but is not a hard cap. Last accepted source CI remains 660/660, Phase 2 ~55%.

## Latest source-only checkpoint — BUILD_12A API stream intake (2026-10-16 IST)

**ACCEPTED OFFLINE, LIVE CENSUS PILOT NOT AUTHORIZED.**
At `a91288633a0b1f506f0a2a7abedec4b407f91bd9` [CI 38910871760](https://github.com/KaranBarua01/CHUCK/actions/runs/38910871760) passed **660/660**
source tests, isolated D1 safeguards and three Worker dry-runs.
An injected fake-response ReadableStream intake checks bounded JSON,
exact Ohio FIPS 39, 2017 NAICS 332710/2023, no redirects or
unknown secret parameters, no suppressed-to-zero conversion, and
safe redacted metadata. The approved next scope is ONE possible
operator-local key-bearing Census API GET, **only after explicit
separate operator authorization, private key registration, real
transport implementation/review and cost confirmation**.
No executable publisher transport, actual HTTP data GET, API key,
Cloudflare/D1 production/paid AI/LYNX integration or spend.
[Approval and stream guard runbook](docs/PART2_BUILD_12A_STREAM_INTAKE_AND_APPROVAL.md).
Part 1 100% scoped, Part 2 ~65%, Part 3 0%, overall ~55%.

## Previous accepted backend checkpoint — BUILD_12A mock safety (2026-10-16 IST)

**BUILD_12A OFFLINE MOCK COMPONENT ACCEPTED; LIVE DATA PILOT NOT YET APPROVED.**
Source `d6cd73639a25738fcee7d72dd850888109913baf` passed [644/644 source tests, isolated local D1 and all three Worker dry-runs](https://github.com/KaranBarua01/CHUCK/actions/runs/38908000489). The in-memory, fictional Census CBP JSON capture safety gate targets **Ohio FIPS 39, NAICS 332710 (2017)** with one simulated attempt, zero redirects/retries, 15s simulated duration and 128KiB response bound. It rejects secret/raw URL/live approval and forged source trust, and reuses the accepted 11F local schema/suppression parser. It has no actual HTTP transport, API key, production D1, AI/model, LYNX integration, paid API, deploy or new billed resource. The existing ~$5/month Cloudflare goal is not a hard spending cap.
See [BUILD_12A mock-only runbook](docs/PART2_BUILD_12A_MOCK_CAPTURE_SAFETY.md), [one-query pilot planning spec](docs/PART2_BUILD_12A_OHIO_MACHINE_SHOPS_PILOT_PLAN.md) and current [canonical handoff](docs/CHUCK_CANONICAL_HANDOFF.md). **BUILD_12A live acceptance stays OPEN pending separate exact-request authorization.** Part 1 100% scoped, Part 2 ~65%, Part 3 0%, overall ~55%.

## Previous accepted backend milestone — BUILD_11F (2026-10-16 IST)

**BUILD_11F — BUILD_11 CLOSED AT F.**
`b7f6d7ee72c545528865ef4d1db2665ca1e18822` passed
[632 source tests, isolated D1 safeguards and three
Worker dry runs](https://github.com/KaranBarua01/CHUCK/actions/runs/38897820256).
The official **2023 Census CBP Data API** is now
the preferred candidate for a separately authorized
one-query first real-source pilot. The API has
dataset/variable/query documentation, currently
requires a key (free registration), and provides
retrieval/analysis terms with privacy/attribution
obligations. The original `www2` static CBP ZIP
remains BLOCKED; BLS QCEW CSV slices are an
independent alternative, not yet collected.
New `shared/cbp23ApiPilotReview.js` and
`scripts/review-cbp23-api-local.mjs` accept
**locally supplied** original Census API-style
JSON with strict source/year/state/NAICS, flags
and missing-data checks but **cannot authenticate
the publisher, call the API or enable the collector**.
[Source-route runbook](docs/PART2_BUILD_11F_SOURCE_ROUTE_AND_HANDOFF.md);
[machine decision](docs/PART2_SOURCE_ROUTE_DECISION_11F.json).
No API key or real data GET, Census ZIP download,
Cloudflare deploy/resource/spend, production D1,
paid AI/model or LYNX/CQI modification.
Next: **BUILD_12A**, only after a separate exact
Census API request approval. Engineering progress
Part 1 100% bounded, Part 2 ~65%, Part 3 0%,
overall ~55% (not real-data readiness).

## Session continuity and build handoff (active collection branch)

**Build 10I source-only checkpoint (2026-10-14):**
The operator's downloaded Census 2023 CBP State ZIP now
**PARSES SUCCESSFULLY OFFLINE** after the narrow `113///`
aggregate-NAICS correction. Source code
`790d338806df9cb62e207a040003941112612d45` passed
[GitHub Actions 38565415204](https://github.com/KaranBarua01/CHUCK/actions/runs/38565415204):
12 focused tests, full source suite, isolated local D1
checks and all three Worker dry-runs. The operator's
local ZIP passed CRC32, 73-column header validation,
scanned 348,204 rows and projected 3 requested industry
totals with no output saved. ZIP SHA-256:
`9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede`.
Publisher-byte authenticity/revision verification remains
PENDING; source approval, production, API/LLM calls and
paid resources remain DISABLED.



The canonical handoff for the CURRENT development branch
`phase2/market-intelligence-collection` is
[docs/CHUCK_CANONICAL_HANDOFF.md](docs/CHUCK_CANONICAL_HANDOFF.md).
Its milestone-closeout and permission-based new-chat rules are also
summarized in [AGENTS.md](AGENTS.md). At every accepted major build,
update the handoff **in the same development-branch commit**, using
current source, CI and operator evidence; do not automatically create
or switch ChatGPT conversations. When a build is complete and a fresh
chat would help, **ask the user first**. On approval, supply a
copy-ready starter and instruct the user to create a new conversation
inside the existing Chuck Project. The previous conversation remains
accessible but should not be relied on as the sole technical record.

This section applies only to the active collection branch. The frozen
Phase 1 `main` and Phase 2 Part 1 branches are NOT reopened.

**Status:** Part 1 bounded single-operator, non-executing foundation
**FROZEN** (scope-specific 100% acceptance). Cloudflare API v0.1.7 remains
deployed with research creation disabled. Collector and Analyst remain
inactive; no crawling, inference or LYNX multiuser access is enabled.

This directory is the only development area for Phase 2 on branch `phase2/market-intelligence`.
It has **no imports, database dependencies, deploy jobs, or runtime bindings to the frozen Phase 1 Workers**.

## Components

| Directory | Existing Cloudflare Worker | Responsibility |
| --- | --- | --- |
| `chph2-mi-api` | `chph2-mi-api` | Secure research-plan creation, status and evidence reads |
| `chph2-mi-collector` | `chph2-mi-collector` | Future vetted-source crawling; no fetch or queue consumer in Part 1 |
| `chph2-mi-analyst` | `chph2-mi-analyst` | Future Workers AI analysis; no inference path in Part 1 |
| `shared` | n/a | Typed-style validation, source access policies, budget reservations |
| `db/migrations` | `chph2-mi-db` | Namespaced evidence, jobs, sources, observations and audits |

Dedicated D1 binding name: `MI_DB`. Database UUID: `0dd4c6e7-98e7-4427-96b4-6e50ccc66618`.

## Safety default

* API `PHASE2_INTEL_ENABLED=false` => no research jobs created by default.
* API bearer secret `MI_API_TOKEN` is required and must be set separately; health is public.
* Collector has no fetch/queue/scheduled handlers; no crawling can run.
* Analyst has no queue/scheduled/inference handlers; configured AI binding makes no model calls.
* Source catalog starts empty and all future entries must pass manual approval.
* No paid third-party APIs, cron, Queues, or other resources are provisioned by this source.
* The $5 Cloudflare target is a product goal, not an enforced billing ceiling.

## Run checks

With Node 22+: `npm test` then `npm run check`.

## Scope and rollout

Part 1 supports bounded **market-level research planning**, not company lead generation.
`POST /v1/research/jobs` can create a *planned* job only after admin enables the feature and configures the secret/database; it does **not** trigger collection or analysis.
`GET /v1/system/db-status` (authenticated schema-readiness), `GET /v1/research/jobs/:id`, `GET /v1/research/jobs/:id/evidence`, and `POST /v1/research/jobs/:id/cancel` are authenticated.
Idempotency is required for job creation; all research statements remain evidence-linked when Part 2/3 are added.

See `docs/DEPLOYMENT.md` for **manual** migration, secret, and deployment prerequisites.

## Progress

See `docs/PHASE2_PART1_PROGRESS.md` for current completion estimate and open acceptance gates.

## v0.1.3: GitHub-only validation

The new `.github/workflows/phase2-validate.yml` runs checks for this branch and **never deploys**. See `docs/API_FIRST_DEPLOYMENT.md` for prerequisites before the first API-only deployment.

## Live API checkpoint (0.1.3)

The **API Worker only** was deployed through a guarded GitHub Actions run on 2026-10-08. Health HTTP 200 and unauthenticated private-route HTTP 403 passed. See `docs/RELEASE-0.1.3-LIVE-API.md` for evidence and the **completed authenticated D1 readiness check**. Collector, Analyst, crawlers, and inference remain inactive.

## Source-only scope and release gates (v0.1.4)

Versioned mission: `config/market-intelligence-scope.v1.json`. Request contract: `contracts/research-request-v1.schema.json` (documentation only; JavaScript validation remains authoritative). Release gates: `docs/PART1_ACCEPTANCE_GATES.md`; LYNX integration boundary: `docs/LYNX_API_V1.md`. No Phase 2 collector or analyst deployment is included. If the operator token was displayed in a screenshot, rotate it in Cloudflare before enabling private operations.

## v0.1.5 security checkpoint (GitHub only)

Current source adds explicit owner checks, a conservative state machine, transactional cancellation/audit, strict idempotency conflict behavior, and negative authorization tests. **No new production deployment**; the public API remains v0.1.3 with job creation disabled. The user has confirmed token rotation, which has not been independently verified. See `docs/AUTHORIZATION_JOB_STATES.md`.

## Live API v0.1.5 (2026-10-08 UTC)

A guarded GitHub Actions run deployed only `chph2-mi-api`, after 33 successful tests and a successful Wrangler dry-run. The deployment verified public health and unauthenticated access controls. See `docs/RELEASE-0.1.5-LIVE-API.md`. The next step is a read-only authenticated D1 check with the rotated server token, performed locally without disclosing that token. Research job creation stays disabled.

## Live D1 verified / v0.1.6 source-only evidence foundation

On 2026-10-09 (local) the authenticated D1 readiness check passed on
the deployed API v0.1.5 using the rotated secret. A GitHub-only v0.1.6
evidence provenance module and tests are staged; they do not alter the
running Worker, D1 schema, or Phase 1. See
`docs/EVIDENCE_PROVENANCE.md` and `docs/LIVE_JOB_ACCEPTANCE_PROTOCOL.md`.

## v0.1.7 supervised acceptance preparation

The Phase 2 API now includes an expiring, synthetic-only one-job acceptance
gate. The source-controlled PowerShell operator script and GitHub workflows
are described in `docs/LIVE_ACCEPTANCE_WINDOW.md`. Normal research creation
still defaults to false, and no new crawling or AI capability is enabled.
The operator must be present before the separate activation commit is made.

## v0.1.7 safe deployment (2026-10-08 UTC)

[GitHub guarded baseline deployment](https://github.com/KaranBarua01/CHUCK/actions/runs/37832584898) passed 49 tests, API dry-run, release and live unauthenticated smoke checks. All research and acceptance-mode flags remain false. See `docs/RELEASE-0.1.7-SAFE-BASELINE.md`. The operator later completed a supervised live synthetic-job test with successful creation, replay protection, cancellation and audit checks. Final disabled-state restoration and the API health check passed in GitHub Actions (run 37919353760).

## v0.1.7 real D1 synthetic lifecycle acceptance

The user executed `scripts/run-live-acceptance.ps1` under the supervised
Cloudflare window and reported PASS for one D1 synthetic job, idempotency,
quota, cancellation, and audit; the cancelled job ID is
`job_95c654b2-9729-4c6a-b042-af0adc27bfef`. See
`docs/RELEASE-0.1.7-LIVE-JOB-ACCEPTANCE.md` for acceptance evidence,
rollback status and remaining scope.

## One-job live test final rollback verified

The supervised GitHub run https://github.com/KaranBarua01/CHUCK/actions/runs/37919353760 finished successfully and restored the
disabled `chph2-mi-api` configuration. Final Worker version:
`a06ca485-8d6b-4625-ac58-33038b6db2a3`. The operator's single synthetic D1 job test passed before
rollback. An authenticated private-status check and manual independent D1 Console
inspection both passed after restoration.
No crawler or AI inference was enabled.

## Phase 2 Part 1 foundation — manual D1 check passed

On 2026-10-09 the operator provided a Cloudflare D1 Console screenshot of
the one-SELECT acceptance audit. The only Phase 2 job was cancelled and
had one creation audit and one cancellation audit; database documents,
evidence and observations were all zero. A private API status check also
confirmed the seven-minute acceptance window closed. See
`docs/D1_READONLY_INSPECTION.md` and
`docs/PART1_FOUNDATION_HANDOFF.md`.

**Important:** Phase 2 Part 1's single-operator foundation has been frozen
with explicit deferrals. This does not approve external crawling, automated
market theses, or LYNX multiuser access. All remain disabled.

## 2026-10-09 scoped Part 1 source freeze

- **65/65 tests passed** and all three Worker dry-runs passed
  ([GitHub Actions run 37942797247](https://github.com/KaranBarua01/CHUCK/actions/runs/37942797247)).
- One-shot acceptance and failed remote D1 audit workflows have been
  explicitly retired, avoiding accidental reactivation by a commit trigger.
- The shared `reserveDaily` helper now rejects non-string operations
  in source; the fix is **not deployed** and requires reviewed promotion
  before future active research creation.
- Frozen tested source: `a600b4139addc4733130c6d3dac5f6349973944b`.
- Read `docs/PART1_FINAL_VERIFICATION.md`,
  `docs/PART1_FOUNDATION_HANDOFF.md` and
  `config/part1-foundation-freeze.v1.json` before planning Part 2.
- **100% refers only to the bounded Part 1 foundation, not the
  Market Intelligence system or original unavailable wider requirements.**

## Part 2 source collection development (new branch only)

Collection development now lives on
`phase2/market-intelligence-collection`, branching from the frozen
Part 1 baseline. Its first v0.2.0-dev.1 increment adds a *proposed*
two-table source-review migration, pending-only draft staging, strict
readiness preview and local SQLite tests. This is not deployed.

[Collection CI run 37950985357](https://github.com/KaranBarua01/CHUCK/actions/runs/37950985357):
**77/77 tests passed** plus all three Worker dry-runs.

The exact difference: Chuck can **prepare and test source approval records**,
but it cannot **collect from those sources**. The Collector Worker still
returns 404, there are zero approved live publisher endpoints, and live
migrations require separate explicit operator approval.

Next: Build a trusted manual approval and source-review decision workflow,
followed by a zero-network-request fetch preview. See
`docs/PART2_BUILDLOG.md` for the plain-language running explanation.

## Part 2 Build 02 — Manual source decisions and preview (source only)

The separate `phase2/market-intelligence-collection` branch now includes
`shared/sourceReviewDecisions.js`. A trusted internal operator function
can record **approved**, **rejected**, and **revoked** decisions in local
D1-adapter tests, with decision reasons and conditional audit writes.

Even after an approval, `chmi_sources.enabled=0` and the source's
effective daily fetch limit remains 0. The hypothetical preview displays
an exact feed and bounded request estimate, but it **never fetches data**.
No real publisher was reviewed, no live migration was applied and the
Collector Worker is still inert. The helper has **no external API route**.

[86/86 source and safety tests plus three dry-runs PASSED](https://github.com/KaranBarua01/CHUCK/actions/runs/37961580233).
Full explanation: `docs/PART2_MANUAL_REVIEW.md`.

Next: safe, fixture-based RSS parsing and network-security preflight, then
manual review of one real source before seeking any live collection approval.

## Part 2 Build 03 — Offline RSS fixture reader

The `phase2/market-intelligence-collection` branch now includes a
**source-only RSS 2.0 fixture reader**. It accepts synthetic XML bytes
already in memory and extracts bounded, attributed article metadata:
headline, canonical HTTPS link, optional publication date and URL digest.
It discards duplicates and source-external links. Dates are not invented.
Records stay unverified and cannot be published or analyzed automatically.

[Validation run 37967387694](https://github.com/KaranBarua01/CHUCK/actions/runs/37967387694)
passed **102/102 tests** and three Wrangler dry-runs. Full simple
explanation: `docs/PART2_RSS_FIXTURE_READER.md`.

This reader does not issue requests, approve actual publishers, write
to remote D1, enable the Collector or invoke an LLM. The parked Chuck
Control Room is not needed for Part 2 work.

## Part 2 Build 04 — Offline safe-collection preflight

**Progress estimate: Part 2 ~38% (+8 points from ~30%).**
Build 04 adds a public-network/IP policy **simulation**, exact reviewed
endpoint gate, fake daily-use and spacing ledger, and a bounded
4-second/64-KiB **simulated response** adapter. It uses the existing
fixture-only RSS normalization module. It does **not** resolve DNS,
contact publishers, make HTTP calls, store records in live D1, or
enable any Worker handler.

[GitHub CI run 37968402734](https://github.com/KaranBarua01/CHUCK/actions/runs/37968402734):
114 tests and three Worker dry-runs passed.
See `docs/PART2_OFFLINE_COLLECTION_GATE.md` and
`docs/PART2_PROGRESS.md`. Next is Build 05 (offline D1 staging and
deduplication). Cloudflare billing remains unverified beyond the
existing $5 target, and no live crawling is permitted.


## Part 2 Build 05 — Offline document storage and deduplication

**Part 2 completion estimate: ~46% (+8 points from 38%).**
Build 05 uses the existing \`chmi_documents\` table to test
parameterized D1-compatible inserts and duplicate protection.
Two fictional RSS documents were saved in an **isolated local SQLite
database** in tests; importing them again inserted zero additional
documents. Original headlines, publisher links, dates and metadata
are preserved. Documents remain \`fixture_unverified\` and create no
market evidence or AI conclusions.

[GitHub CI run 37969637031](https://github.com/KaranBarua01/CHUCK/actions/runs/37969637031):
**126/126 tests passed** plus all three Worker dry-runs.

**No live D1, Worker or publisher was contacted.** No new database
migration or crawler activation was made. See
\`docs/PART2_OFFLINE_D1_INGESTION.md\` and \`docs/PART2_PROGRESS.md\`.
Next is Build 06: real-source rights review, secure outbound transport,
enforced usage quotas and separately authorized controlled live pilot.


## Part 2 Build 06A — Real source candidate and offline quota reservations

**Part 2 engineering progress: ~50% (+4 percentage points from 46%).**
The Federal Reserve Board's official press release RSS endpoint is now
recorded as a possible first collection source. Its access approval
is **PENDING**; robots.txt and live delivery remain unverified.

\`db/migrations/0003_phase2_pilot_quota.sql\` is a proposed **not applied**
four-table migration for per-source and global request limits and a
cross-day request clock. The corresponding **pure** SQL planner is
tested only in local SQLite, including duplicate and race conditions.

[GitHub Actions run 37973068647](https://github.com/KaranBarua01/CHUCK/actions/runs/37973068647):
**142/142 tests passed**, plus all three no-deploy Worker dry-runs.
Read \`docs/PART2_FIRST_REAL_SOURCE_AND_RELEASE_GATES.md\`
for publisher review, rights, security, Cloudflare and usage gates.

The full Build 06 remains incomplete: no real publisher feed was
processed by Chuck and no live Cloudflare D1 migration, source approval,
network call, AI invocation or Worker deployment occurred. The parked
LYNX/Control Room remains out of scope for this work.

## Part 2 Build 06B.2 — Offline robots review and release checklist

**Part 2 engineering estimate ~55% (+2 points from 53%).** After Build 06B.1's simulated response gate, Build 06B.2 adds an **offline sample robots.txt reviewer** and eight non-bypassable release blockers. The first Federal Reserve RSS candidate stays pending and disabled. An Allow rule in a fictional robots file does **not** establish legal or automated-access permission.

[GitHub Actions run 37979724517](https://github.com/KaranBarua01/CHUCK/actions/runs/37979724517): **165/165 source tests passed**, zero failures/skips; three Wrangler dry-runs succeeded. All frozen branches remain intact, and **nothing was deployed or applied to Cloudflare D1**.

See `docs/PART2_ROBOTS_AND_RELEASE_GATES.md` and `docs/PART2_PROGRESS.md`. Next: independently verify real publisher rules, solve Cloudflare egress safety, and separately authorize isolated D1/live-pilot checks.

## Part 2 Build 06B.3A — Evidence and local D1 smoke

**Part 2 estimate: ~57% (+2 points from 55%)**. The new dated
Federal Reserve review dossier records what official RSS, general reuse
and security policy pages establish, while explicitly labeling the
real robots rules, feed bytes and automated-use approval as UNKNOWN.
The fail-closed module prepares a non-executable, fixed-host one-request
design; it never retrieves a real feed or changes source approvals.

[GitHub Actions run 37981295388](https://github.com/KaranBarua01/CHUCK/actions/runs/37981295388): **176/176 Node tests** passed, plus three Wrangler Worker
dry-runs and a **local D1 test** applying the three existing migrations
to a dummy D1 fixture and verifying the four quota tables. This is
not a remote D1 test and does not activate live collection.

See `docs/PART2_EVIDENCE_AND_LOCAL_D1.md` and the updated
`docs/PART2_PROGRESS.md`. Next is an independently reviewed real
publisher-policy check and a separately authorized isolated remote
D1/egress proof, not automatic deployment.


## Part 2 Build 06B.3B — Multi-connection quota and fixed-origin contract

**Part 2 engineering estimate: ~59% (+2 points from 57%).**
The build adds separate file-backed SQLite connections to test quota
contention and reservation rollback. It also constructs and validates
a no-network Request object for the one exact pending Federal Reserve
RSS endpoint, rejecting changed URLs, forwarded credentials, automatic
redirects and missing abort controls.

[GitHub CI run 38234426376](https://github.com/KaranBarua01/CHUCK/actions/runs/38234426376):
**190/190 tests passed**, plus all three Worker dry-runs and a
separate Wrangler local D1 schema smoke.

The real source remains pending, no approved machine rights or
verified robots policy exist, and there is no production fetch
or remote D1 concurrency proof. No Worker or D1 deployment occurred.
Read docs/PART2_LOCAL_CONCURRENCY_AND_EGRESS.md and
docs/PART2_PROGRESS.md. The next stage requires explicit approval
to test a new nonproduction remote D1 database and separately
verify outbound network security and publisher permissions.


## Part 2 Build 06B.3C — Local Worker D1 atomic batch proof

**Part 2 engineering estimate ~62% (+3 points from 59%).**
A separate test-only Worker now uses the real D1 Worker binding
interface while running under LOCAL Wrangler on loopback, with
fictional sources and a dummy local D1 database. It checks the
six-statement quota batch, duplicate token rejection, source
revocation, cross-day behavior and concurrent Worker requests.
Exactly one of eight competing requests acquired a quota slot.

[GitHub CI run 38242069807](https://github.com/KaranBarua01/CHUCK/actions/runs/38242069807):
193/193 source tests passed, local Wrangler D1 migration and
Worker D1 binding proofs succeeded, and three Worker dry-runs passed.

No Worker was deployed. No live publisher was contacted, and no remote
D1 migration or rights approval occurred. Remote D1 concurrency,
true robots policy and outbound connection security remain blocked.
See docs/PART2_WORKER_D1_BATCH_PROOF.md and docs/PART2_PROGRESS.md.

## Part 2 Build 06B.3D — Nonproduction remote D1 handoff

**Status: source-only preparation, remote execution not yet performed.** The new guarded test procedure uses a separate, newly created D1 database and the existing local-only Worker D1 batch test. The Worker stays bound to 127.0.0.1 and is NOT deployed. Cloudflare remote D1 bindings allow database operations without publishing an endpoint.

Scripts validate Cloudflare account ID, exact new database name/UUID and fresh schema before issuing any remote SQL. A separately gated cleanup script deletes the verified test database after inspection. Neither script is called from GitHub CI, the API, Collector, Analyst, cron or scheduled tasks. No publisher crawling or remote D1 changes have occurred through this build.

Current estimate remains Part 2 **62%**, overall Phase 2 **~54%** until a remote test is actually completed. See docs/PART2_REMOTE_D1_NONPROD_RUNBOOK.md.

**Build 06B.3D source validation:** [GitHub Actions run 38243959184](https://github.com/KaranBarua01/CHUCK/actions/runs/38243959184) — 202/202 tests passed, three Worker dry-runs, and the local Worker D1 proof. **This is not remote Cloudflare D1 acceptance.** Actual remote provisioning, testing and deletion are pending. Part 2 remains 62%.

## Part 2 Build 06B.3E-A — Integrated offline RSS safety

A fictional bounded RSS response can be checked for malicious XML structure, transformed into unverified metadata and turned into parameterized D1 insert statements, without live HTTP or D1 writes. SQLite tests verify idempotency. These are not production parser or real-source permissions. Remote D1 testing is still unexecuted, so the engineering estimate remains **Part 2 62%**. See docs/PART2_BOUNDED_OFFLINE_RSS_PIPELINE.md.

**Build 06B.3E-A acceptance:** [GitHub Actions run 38249858473](https://github.com/KaranBarua01/CHUCK/actions/runs/38249858473), **213/213 tests
passed**, local D1 migration and Worker quota checks passed, and
three Worker dry-runs passed. No real network or remote Cloudflare
operations occurred. Part 2 remains 62%, overall ~54%.


## Build 07A — First offline market brief (development only)

Generate a multi-source fictional report using:
npm run brief:demo

Exercise the existing bounded RSS fixture pipeline all the way to
the Markdown brief (no network or remote D1):
npm run brief:rss-demo

To produce a real operator-supplied UNVERIFIED brief, copy
examples/market-brief-template.v1.json, enter your manually
collected source links and notes, then use
node scripts/build-market-brief.mjs your-input.json > market-brief.md

These are local tools, NOT an activated collector, verified analysis
engine, live dashboard or production deployment.
See docs/PART2_FIRST_MARKET_BRIEF.md.


## Build 07B — Dynamic market inputs (no hardcoded market)

    npm run research:dynamic -- \
      --market "Battery recycling" \
      --region "European Union" \
      --question "How are demand and policy pressures changing?" \
      --signals demand,policy,risk

The market and region are supplied at runtime, not compiled into
Chuck. The command produces an UNEXECUTED source-search plan and
a research brief (empty unless --cards-file is supplied). Search
suggestions alone are not real market evidence. No network, D1 or
paid LLM calls are made; the live Collector stays disabled.
See docs/PART2_FIRST_MARKET_BRIEF.md.


## Build 07C.1 — Learning new terminology with provenance

When the dynamic research command includes both --cards-file and
--memory-file, Chuck saves bounded new term candidates from
operator-supplied headlines/notes for that market and region.
Use terms:review to approve or ignore terms before they influence
future (still unexecuted) search suggestions.

    npm run research:dynamic -- \
      --market "Automotive" --region "USA" \
      --question "Where are emerging opportunities in automotive technology?" \
      --signals technology,risk \
      --cards-file examples/term-learning-demo-cards.v1.json \
      --memory-file chuck-term-memory.json

Then:

    npm run terms:review -- \
      --memory-file chuck-term-memory.json \
      --market "Automotive" --region "USA" \
      --term "software-defined vehicles" --action approve

Do not treat a term mention as evidence that a claim is true.
Term memory is local and Git-ignored. No automatic
publisher fetching, Cloudflare D1 writes, or paid LLM calls.
See docs/PART2_TERM_MEMORY.md.


## Build 07D.1 — One-shot real public-index discovery (operator consent)

Chuck can now create and optionally execute one real search against
the public GDELT DOC 2.0 metadata index, for runtime-selected
markets and regions, without publisher scraping or Cloudflare costs.

    npm run research:discover -- \
      --market "Automotive" --region "USA" \
      --question "Where might automotive markets be growing?" \
      --signals demand,technology,risk

By default this is PLAN ONLY (ZERO network).
To explicitly authorize ONE provider metadata query, append:

    --confirm-live-search I_APPROVE_ONE_GDELT_PUBLIC_SEARCH

A local two-requests-per-UTC-day ledger prevents repeated calls.
All discovered links are UNVERIFIED and NOT READY.
See docs/PART2_PUBLIC_INDEX_DISCOVERY.md before opting in.


## Build 07D.2 — Alternative public news RSS discovery (opt-in)

A provider connection timeout prevented GDELT searches.
Chuck now supports a SECOND provider, Bing News public RSS,
without switching automatically or sharing the GDELT budget.

    npm run research:discover-bing -- \
      --market "Automotive" --region "USA" \
      --question "Where are automotive growth opportunities?" \
      --signals demand,technology,risk --lookback-days 30

Preview mode is fully offline. Live mode requires explicit
operator consent. Read docs/PART2_PUBLIC_INDEX_DISCOVERY.md.


## Bing RSS date diagnostics and offline replay (Build 07D.2B)

After a successful Bing RSS connection, the provider returned
nine items but all nine were excluded by the 30-day feed
timestamp window. Chuck now distinguishes too-old, future
and undated feed timestamps rather than silently claiming
fresh evidence. Future opted-in live runs may include
--save-feed-file new-name.bing-feed.xml, then replay the local
XML without network or quota spending with
npm run research:replay-bing (see
docs/PART2_PUBLIC_INDEX_DISCOVERY.md). Previous Bing
responses were not saved and cannot be replayed.


## Build 08A — Local source verification queue (no live network)

A new fully offline command organizes saved Bing or GDELT index-link
JSON files into unverified publisher-review checklists with stable review
IDs. It does NOT read publisher articles or produce verified facts.

    npm run research:triage -- \
      --market "Automotive" --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk \
      --provider bing \
      --cards-file automotive-round2.bing-discovery.json

The prior Bing output is an empty array, so the queue remains NOT READY.
Detailed procedures are in docs/PART3_OFFLINE_SOURCE_REVIEW.md.


## Build 08B - Offline manual evidence dossier, automated analysis blocked

Build 08A's local saved *.review-queue.json can generate an empty/manual
evidence form and a conservative human-review readiness report:

    npm run research:evidence -- \
      --review-file automotive.review-queue.json \
      --save-template-file automotive.manual-evidence.json

    npm run research:evidence -- \
      --review-file automotive.review-queue.json \
      --dossier-file automotive.manual-evidence.json

No news request, article fetch, model invocation or Cloudflare write.
The current empty Bing discovery produces zero observations and stays
NOT_READY_FOR_AUTOMATED_ANALYSIS. See docs/PART3_MANUAL_EVIDENCE_DOSSIER.md.


## Build 09A - Operator-selected Bing News search lenses (offline preview)

The previous broad Automotive/USA Bing RSS index query retrieved one
listing-page candidate and eight stale feed entries. Plan distinct,
bounded signal-lens queries WITHOUT making provider requests:

    npm run research:plan-bing-lenses -- \
      --market "Automotive" --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk --lookback-days 30

The existing discovery CLI now supports --search-lens technology
(or another requested signal or counter_evidence), retaining PLAN ONLY
behavior unless the operator independently confirms a one-shot query.
The existing Bing two-request-per-UTC-day ledger, 64 KiB feed cap,
no publisher fetch and strict date exclusion remain unchanged.
No provider support for query Boolean operators is guaranteed.
See docs/PART2_BING_SEARCH_LENSES.md.


## Build 09B — Compare two saved Bing RSS snapshots offline

After one broad and one technology-focused Automotive/USA Bing News RSS
capture on 2026-10-13, source dates remained sparse. Compare the saved
local feeds without making a new request:

    npm run research:compare-bing -- \
      --market "Automotive" --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk --lookback-days 30 \
      --baseline-feed-file automotive-oct13.bing-feed.xml \
      --baseline-as-of "2026-10-13T08:44:08Z" \
      --focused-feed-file automotive-tech-oct13.bing-feed.xml \
      --focused-as-of "2026-10-13T09:55:43Z" \
      --focused-lens technology

Read-only. No provider HTTP, publisher fetch, quota reservation, output
files, Worker deployment, D1 write or AI call. Labels and capture times
are operator-declared, NOT attested by the raw RSS bytes. Comparison
does not prove Bing operator behavior or the relevance of any source.
See docs/PART2_BING_FEED_QUALITY_COMPARISON.md.


## Build 10A — Official publisher-first Automotive/USA source candidates

The two real Bing searches returned only one weak listing-page candidate,
so source selection has moved to an explicit, HUMAN-REVIEW-ONLY official
publisher shortlist. Preview four source-specific research candidates
for US automotive demand, capacity, technology and risk:

    npm run research:publisher-first -- \
      --market "Automotive" --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,capacity,technology,risk

The four candidates are federal Census retail data, Federal Reserve motor
vehicle assembly statistics, NHTSA safety data and federal EV-charging
dataset pointers. Every item is a disabled source review draft, NOT an
approved data endpoint or verified factual claim. No Bing credits,
publisher downloads, remote D1 writes, Workers, AI or deployments.
See docs/PART2_PUBLISHER_FIRST_PILOT.md before any real source collection.


## Build 10B - Local Federal Reserve G.17 CSV ingestion (NO NETWORK)

A manually uploaded Federal Reserve G.17 Table 3 CSV (35,071 bytes)
was structurally parsed in an isolated development environment:
6 monthly series, 1967-01 through 2026-08, 716 periods and 3,912
populated readings. File contents are NOT independent publisher
verification or approval to download automatically.

Copy your manually downloaded FRB_G17.csv to this directory (Git ignored),
then run:

    npm run research:ingest-frb -- \
      --file FRB_G17.csv \
      --save-normalized-file automotive-g17-aug2026.g17-normalized.json

This produces an optional local, no-overwrite normalized JSON packet,
with SHA-256, exact source decimal strings and blocked publisher/evidence
status. No HTTP, D1, models or Cloudflare calls occur. Release date,
rights and robots require independent publisher review. See
docs/PART2_FRB_G17_OFFLINE_INGESTION.md.


## Build 10C — Operator-only Federal Reserve G.17 source verification gates

This is a source review workflow, NOT source approval. It creates an eight-step
manual review worksheet for the existing official Federal Reserve candidate.
Each operator-reported observation remains unverified. No new live endpoint,
HTTP request, official source permission, Worker deployment, D1 write or
AI call is made; max active publisher requests per day stays ZERO.

Create a local blank worksheet with:

    npm run research:verify-frb-source -- \
      --save-draft-file automotive.frb-source-review.json

Review that JSON file manually, then run the local checks again:

    npm run research:verify-frb-source -- \
      --review-file automotive.frb-source-review.json \
      --save-packet-file automotive.frb-source-verification.json

Optionally add an operator-provided local `--csv-file FRB_G17.csv` to
include its bounded content hash/period summary (still NOT authenticated
publisher evidence). All output files are ignored by Git and cannot be
reused to activate source approval. See
[docs/PART2_FRB_G17_SOURCE_VERIFICATION.md](docs/PART2_FRB_G17_SOURCE_VERIFICATION.md).


## Build 10D — Local G.17 historical text reader (OFFLINE ONLY)

The new `research:ingest-frb-text` command parses a manually supplied `auto_sa.txt`
(up to 64 KiB) into unverified exact-decimal G.17 observations. Optional
`--csv-file FRB_G17.csv` compares against the independently supplied CSV.
The operator's 2026-10-13 Windows replay supplied both original files
and proved all 3,912 exact-decimal values matched with zero mismatches.
This is not publisher authentication or source approval.
No crawler activation, source approval, D1 write, Worker deployment, or AI.

From this folder run `node --test tests/frb-g17-offline-text.test.mjs`, then
`npm.cmd run research:ingest-frb-text -- --file auto_sa.txt`. The local TXT
file and optional `*.g17-text-normalized.json` are Git-ignored.

## Build 10E — G.17 access review (documentation only, still blocked)

Official Board documentation has been reviewed for the G.17 historical TXT,
DDP automated-download instructions, monthly release/revision schedule,
security policy and Federal Reserve/FRED usage distinctions. The Board's
official Economic Data -> G.17 contact form is the recommended inquiry
route. No inquiry has been submitted because sender details are required,
and no email connection is present. The draft questions, source references
and eight-gate summary are in
[docs/PART2_FRB_G17_SOURCE_VERIFICATION.md](docs/PART2_FRB_G17_SOURCE_VERIFICATION.md).
No automated access, publisher approval, Cloudflare or AI changes. 10E
is a pending permission-review milestone, not an accepted live release.


## Build 10E — Open-data-first discovery (no publisher contact)

The operator has replaced the contact-first Federal Reserve access strategy
with a **documented open-data, no-individual-permission-contact** policy.
The previously drafted inquiry was NEVER sent and is superseded.
The historical G.17 offline TXT/CSV parser and cross-format match remain valid.

New offline preview (no API calls or Cloudflare changes):

```powershell
npm.cmd run research:open-data -- --market "Automotive" --region "USA" --question "Where are emerging automotive market opportunities?" --signals demand,capacity,technology,risk
```

This matches a curated, no-signup official API catalog to runtime market,
region and research angles. It identifies missing coverage, source definitions,
published access/reuse references and contrary research angles, but
approves NO source and collects NO data. No scraping search-engine result
pages. See [docs/PART2_OPEN_DATA_FIRST_SEARCH.md](docs/PART2_OPEN_DATA_FIRST_SEARCH.md).
A documented free data API is not necessarily unrestricted for commercial
reuse, AI analysis or bulk crawling. Skip unclear/restricted sources rather
than requesting special access. Production budgets and all approval gates
stay disabled until a separate scoped release.

## Build 10F — Local NHTSA vehicle-recall reader, no API calls

Source-only implementation of one official public-data **risk** facet.
The request builder outputs a non-executable NHTSA `recallsByVehicle`
GET URL for a make, model and year, but NEVER sends that GET.
The local JSON parser validates at most 64 KiB and 64 campaign rows.
It records a file hash and preserves original narrative fields as
UNVERIFIED data. The committed synthetic example contains two
completely invented records and no genuine product-safety claims.

Offline Windows verification from this directory:

```powershell
node --test tests/nhtsa-recalls-offline.test.mjs
npm.cmd run research:preview-nhtsa -- --make "Example Motors" --model "Prototype" --year 2025 --json-file examples/synthetic.nhtsa-recalls.json
```

The report must show `NOT executed`, two fictional campaigns and
`NOT VERIFIED EVIDENCE`. The files and limits are documented in
[docs/PART2_NHTSA_OFFLINE_RECALLS_ADAPTER.md](docs/PART2_NHTSA_OFFLINE_RECALLS_ADAPTER.md).
The official NHTSA API traffic policy restricts bulk VIN lookups;
the offline adapter has no VIN or automatic publisher access code.
Published source terms and a separate operator release are required
for any future single live API test. Do not contact any publisher
to negotiate permission; use compatible published open-data terms
or skip the candidate. Production D1, Workers, models and spending
remain disabled.


## Build 10G — Operator-supplied 100-site manufacturing discovery watchlist

The six industrial-sector groups cover 100 submitted entries and
99 distinct hosts. Sites include trade publications, associations,
site-selection portals and some government publications, which
are NOT all open data or approved scraping targets.
Four catalog entries have documented scraping restrictions,
two have subscription/licensing limitations, one is an
official documented API candidate, and the other 93 need
individual published-terms review.

This watchlist is explicitly **manual research/discovery only**:
no live publisher requests, full-text extraction, RSS feed
activation, D1 writes, paid data, AI inference or Cloudflare
deployment. It is kept separate from the existing trusted
source registry.

Read-only Windows CLI preview:

```powershell
npm.cmd run research:industry-watchlist -- --market "Automotive" --region "USA" --question "Find evidence of US manufacturing expansion and supplier opportunities" --signals capacity,supply,technology,risk --max-sources 10
```

View [source catalog](config/manufacturing-observers.v1.json)
and [review/limitations](docs/PART2_MANUFACTURING_OBSERVER_WATCHLIST.md).
The preview shows up to ten cross-sector examples;
all 100 remain cataloged with disabled permissions.
Start any future live collection with a much smaller
set of demonstrably compatible published APIs/RSS feeds,
not a 100-site scraper or a licensing bypass.


## Build 10H — Offline official industrial statistics

**Source-code only, no live data collection.** We added:
- Census NAICS 2022 industrial sector hypotheses, explicitly gated
  against 2017/2022 classification-vintage mismatches.
- Census CBP 2023 state CSV fixture adapter (2017 NAICS,
  establishment/mid-March employment and noise-flagged payroll).
- BLS QCEW annual CSV fixture adapter (private ownership,
  annual-average employment, annual wages and suppression rules).
- Source-discovery entries for CBP and QCEW public bulk CSV.
  Census AIES 2024 and Census Robotics 2022 are registered
  **metadata only** until their separate layouts are reviewed.

Offline Windows commands from this directory:

```powershell
node --test tests/industry-official-statistics.test.mjs
npm.cmd run research:naics-targets -- --vintage 2017
npm.cmd run research:industry-stats -- --dataset cbp_state_2023 --file examples/synthetic.cbp-state.csv --year 2023 --naics-vintage 2017 --codes 336412,333242
npm.cmd run research:industry-stats -- --dataset qcew_annual --file examples/synthetic.qcew-annual.csv --year 2025 --naics-vintage 2022 --codes 336412,333242
```

**All example statistics are fabricated.** They validate parsing
only and may not appear in market reports as real claims.
Both readers limit local CSV extracts to 256 KiB / 1,000 rows,
and issue no API requests. CBP annual payroll has units of
thousands of USD; QCEW annual wages are USD. Neither contains
individual company identities. Publishing, economic conclusions,
production D1 writes and live collectors remain disabled.
Read [Build 10H runbook](docs/PART2_OFFICIAL_INDUSTRIAL_STATISTICS.md).


## Build 10I — Census CBP 2023 state ZIP full-layout projection

Build 10I adds a new `research:project-cbp23` command for
**operator-local** Census state ZIP archives. It is NOT a
downloader, web crawler, Cloudflare feature or verified market
thesis. The archive reader validates one canonical state-data
member in a bounded ZIP (24 MiB maximum), streams at most
256 MiB of expanded source CSV, matches the 73-column
published Census 2020–2023 state layout, validates CRC32 and
local hashes, and filters six-digit NAICS / state records
(`LFO=-` only). It produces a bounded 10-column CBP CSV
projection and runs it through the existing Build 10H
parser, retaining 2017 NAICS and noise/suppression flags.

Offline synthetic regression tests (do NOT need publisher data):

```powershell
node --test tests/cbp23-state-zip-offline.test.mjs
```

After a separately documented manual browser download of
`cbp23st.zip` from the official U.S. Census 2023 CBP
State dataset page into this directory, preview ONLY:

```powershell
node .\scripts\project-cbp23-state-zip.mjs --zip-file "cbp23st.zip" --codes "336412,333242" --states "09,39"
```

**Use direct Node on Windows:** In the operator's initial
npm invocation, forwarding `--states 09,39` stripped the
leading zero and produced `9,39`. Direct Node with a
quoted `"09,39"` preserves the FIPS codes.
The operator reran this command against the downloaded local
ZIP and it succeeded: **348,204 source records examined, 3
six-digit totals projected, CRC32 PASS, 73-column header PASS**.
Successful local parsing does not authenticate the publisher
revision, approve live collection or establish sector growth.

To save a local, Git-ignored no-overwrite projection, add:
`--output filtered.cbp-state.csv`. No ZIP or real CSV data
are committed or automatically collected. The reported
file digests authenticate only the operator-local bytes;
their genuine publisher origin and revision status remain
unverified until an independent source review.

Official references, limitations, ZIP feature exclusions,
publisher-vintage rules and optional export procedure:
[Build 10I runbook](docs/PART2_CBP23_STATE_ZIP_PROJECTION.md).
The 100-site trade publisher list remains review-only,
and live sources, D1, Cloudflare Workers and LLMs remain
disabled. Part 2 remains approximately 65% engineering.

## Build 10J.1 - Official Census release provenance dossier (documentary review)

The official 2023 CBP publication release and Census State ZIP directory
listing have been corroborated, together with 2017 NAICS vintage,
noise and establishment definitions, current 2023 latest-reference-year
status, and Census citation guidance. **The local ZIP is still NOT
authenticated against an official publisher checksum or signed release.**
No official SHA-256 or complete ZIP-specific revision/errata ledger was
found in the reviewed documents, and automated data access is not
approved. This is a documentation-only research step, not a completed
Build 10J source-authentication gate.

Read [Build 10J.1 provenance review](docs/PART2_CBP23_SOURCE_PROVENANCE_10J.md).
Next: design a fail-closed, zero-network provenance evidence packet;
do not repeat the accepted Build 10I tests or manually imported ZIP.
All sources, spending, Workers, production D1 and model calls remain disabled.

## BUILD_10J.2 — Offline Census CBP provenance review

The `research:cbp-provenance` command produces a read-only, explicitly
blocked source-evidence report. Optional local no-clobber reviews and
packets are Git-ignored. Even if an operator manually claims a government
checksum that matches the local Build 10I ZIP hash, the source stays
**NOT authenticated** and all collection and production gates remain OFF.
GitHub Actions runs the new source-only tests; local PowerShell is not
required for BUILD_10J.2.
See [the source-only 10J.2 runbook](docs/PART2_CBP23_PROVENANCE_PACKET_10J2.md).

## BUILD_10J.3 — Census release verification plan (zero network)

CHUCK now has a deterministic, offline CBP 2023 State ZIP source-verification
decision tree. The `research:cbp-release` CLI shows three possible ways
to verify or corroborate official archive data: an independently attested
government checksum (not located in the reviewed documentation), a
separately approved single official-host HTTPS request, or a narrow
Census API cross-check (content-level only; NOT publisher-byte proof).

No archive is fetched or opened. Operator-entered receipt hashes, even
when identical to the accepted Build 10I local ZIP SHA-256, can never
authenticate the source or enable collection. Census API terms and
no-business-reidentification/attribution restrictions are documented
separately from rights for the static Census ZIP. See
[BUILD_10J.3 release plan](docs/PART2_CBP23_RELEASE_VERIFICATION_10J3.md).
The existing source-only GitHub Actions workflow tests this feature,
without requiring PowerShell, Cloudflare writes or new API keys.

## BUILD_10J.4 — Zero-network Census CBP access preflight

The new `research:cbp-access-preflight` command produces a **blocked,
nonexecuting** plan for a *possible* single exact official 2023 Census
State ZIP GET. Its proposed transport has one maximum future attempt,
zero retries/redirects, a 24 MiB ZIP cap, 256 MiB expanded cap, strict
format validation and no credentials or scheduled collection. **Active
approved requests remain ZERO** until a separate user approval and
review of exact www2 host access/robots policies. Nothing downloads.

The [10J.4 source-access runbook](docs/PART2_CBP23_ACCESS_PREFLIGHT_10J4.md)
records official references and outstanding rights/budget gates. Census's
current CBP API page now explicitly requires an API key; earlier generic
no-key query guidance does not apply to present CBP API access. We have
updated the older planning guard accordingly. API and bulk ZIP access
remain separate; no API key is needed for offline planning. The existing
GitHub Actions workflow tests this without local PowerShell.

## BUILD_10J.5 — Documented public bulk downloads; automated access still unknown

Census' Open Data page explicitly directs users to its public FTP
server to download full datasets, and the 2023 CBP State ZIP is listed
in its official release/index. Current www2 robots directives could
not be verified by this documentary review; absence of that evidence
must not be treated as permission or prohibition. The preflight code
distinguishes official PUBLIC download support from independently
unverified AUTOMATED retrieval. Every network, source-trust and
production permission remains disabled.

See [10J.5 bulk-host documentary evidence](docs/PART2_CBP23_BULK_HOST_REVIEW_10J5.md).
Future analysis engineering can continue offline without new source
requests, paid API keys or repeating the accepted 10I local parsing.

## BUILD_10K — Offline competing-signal quality diagnostics

Run npm script research:evidence-quality for the committed FICTIONAL
six-card example. A new pure evidence-quality assessor extends the existing
offline brief and requires an exact human-supplied annotation for each card.
It flags copied/reposted original sources, stale or unknown publisher dates,
suppressed/missing numbers, noncomparable metric scope and 2017-versus-2022
NAICS, plus potential opposing *operator tags* from different declared roots.
No verification or independent confirmation is inferred from author labels
or a matching methodology ID. The module NEVER establishes market growth,
a forecast, a conclusion, source rights, production readiness or publication.

Read [BUILD_10K source-only runbook](docs/PART2_OFFLINE_EVIDENCE_QUALITY_10K.md).
GitHub-hosted tests require neither PowerShell nor a real Census archive.
Private local source notes and JSON reports are Git-ignored. The prior
Census ZIP authentication, host-specific access and crosswalk blockers
remain unresolved. No network, D1, paid model or deployment is activated.

## BUILD_10L — Offline, prioritized evidence-gap research queue

Run \`npm run research:evidence-gaps\` for a six-card **FICTIONAL**
example, using the existing BUILD_10K source notes and annotations.
BUILD_10L recomputes the accepted quality diagnostics and produces
bounded P0/P1/P2 manual research questions, with exact source references
and proof requirements for original publications, methodology, publisher
dates, suppression, source independence, NAICS crosswalk and apparent
operator-tagged contradictions. A task priority is NOT market impact,
factual certainty or permission to execute a search.

The module never executes searches, source fetching or automatic research,
never trusts a precomputed user-supplied approval flag, and does not
create a market verdict. Its maximum 72 displayed tasks explicitly
flag any omitted lower-priority gaps. \`--input-file\` accepts only
bounded local \`*.operator-evidence-quality.json\`; optional
\`*.operator-evidence-gap-report.json\` outputs are Git-ignored.

[BUILD_10L source-only runbook](docs/PART2_OFFLINE_EVIDENCE_GAP_QUEUE_10L.md)
documents the diagnostics-to-task mapping and manual proof requirements.
GitHub Actions runs source tests, local isolated D1 checks and Worker
dry-runs without operator PowerShell, paid APIs, new Cloudflare resources
or production operations. Independent Census ZIP authenticity, publisher
access policy and actual market analysis remain blocked.

## BUILD_10M — Offline human research review activity

BUILD_10M extends the accepted 10L deterministic research-gap queue.
The `research:human-review` npm command runs four FICTIONAL operator
activities against the six-card synthetic 10K evidence notes: a
human-reported document inspection, an apparent disagreement,
an unavailable date and a deferred NAICS crosswalk. All outcomes
remain `UNVERIFIED`; manual inspection is NEVER independent
publisher-byte authentication, legally cleared reuse, validated
economic evidence or a market decision.

The operator can generate a private draft from a local 10K evidence
input via `--from-quality-file`, then attach no more than three
bounded manual HTTPS citation pointers per task. The code
recomputes every 10L task from original 10K input, rejects fabricated
tasks or approval flags, and preserves unreviewed tasks and overflow.
No URL is fetched; publishing, AI, real collectors, D1 writes and
production remain disabled. Input/output drafts are ignored and
saved only on explicit local request with no-clobber protection.

See [BUILD_10M human research activity runbook](docs/PART2_OFFLINE_HUMAN_RESEARCH_REVIEW_10M.md).
GitHub Actions tests this source-only feature without requiring
local PowerShell, Census ZIP re-reads, API keys or paid providers.

## BUILD_10N — Integrated offline research workspace pilot

Run `npm run research:workspace` for one complete **FICTIONAL**
walkthrough connecting 10K source-quality diagnostics, 10L research gaps
and 10M manually reported research activities. It derives one
non-publishable, deterministic workspace from the original 10M input,
not from imported user-asserted verified reports.

A single view now shows the source family/reprint counts, conflicting
operator tags, missing/suppressed numbers, NAICS/period comparability,
P0/P1/P2 questions, human activity logs and blockers to a market
conclusion. An optional **static, script-free local HTML** export can be
saved with `--save-html-file demo.operator-workspace.html`; an optional
JSON report is saved with `--save-report-file
demo.operator-workspace-report.json`. They are Git-ignored,
no-clobber, and all contents remain unverified.

This is not a live LYNX website, publisher crawler or AI analyst.
It requires no network, API key, paid LLM, production D1, Cloudflare
Worker deployment, PowerShell or real Census ZIP data. The accepted
source-authentication and usage-rights blockers remain unchanged.
See [BUILD_10N integrated offline workspace runbook](docs/PART2_OFFLINE_RESEARCH_WORKSPACE_10N.md).

## BUILD_10O — LYNX read-only browser interface (offline pilot)

**New ready-to-open file:** [`lynx-pilot/index.html`](lynx-pilot/index.html).
Use GitHub's **Download raw file** command and open the saved HTML
in your browser. No PowerShell, installation, account token, paid
API, Cloudflare deployment or publisher requests are needed for the
fictional UI demo.

This interactive LYNX-styled local page shows evidence coverage,
P0/P1/P2 manual research tasks, human activity, source-lineage caveats
and blocked market conclusions. You can search/filter tasks, open
their details and change between Overview, Research queue, Human
activity and Blockers. A local file picker may display an **existing
BUILD_10N** `*.operator-workspace-report.json` export without uploading
it or writing to the filesystem.

The bundled five-task **FICTIONAL UI EXAMPLE** is illustrative, not
the full canonical 10N worklist. Imported reports are always treated
as UNVERIFIED operator notes even when their internal flags match
the blocked 10N schema. No source document is fetched, no market
judgment inferred and no future production permissions are granted.
The separate existing `dashboard/index.html` status viewer is not
changed or connected to this pilot.

See [BUILD_10O LYNX offline UX runbook](docs/PART2_LYNX_OFFLINE_PILOT_10O.md)
for the local UI walkthrough, security/permission boundaries and
future server-side LYNX requirements. `npm run research:lynx-pilot`
runs the optional Node regression tests in development; the default
GitHub CI also runs them automatically. No operator terminal is
needed to try the sample HTML locally.

## BUILD_10P — Browser-native offline evidence import

LYNX's [single-file local pilot](lynx-pilot/index.html) can now
compute the **accepted 10K → 10L → 10M → 10N** pipeline *in your
browser* by opening existing `*.operator-evidence-quality.json` or
`*.operator-human-review.json` files with the file picker. A separate
pre-exported 10N JSON report is no longer required. Previously created
`*.operator-workspace-report.json` files remain supported.

The source validators are **unchanged** and reproducibly bundled
inside the downloaded HTML using
`scripts/build-lynx-browser-core.mjs`. CI checks that the embedded
source equals the checked-in originals, and synthetic tests compare
Node versus browser-produced reports. Use
`npm run research:lynx-core:check` to validate the bundle and
`npm run research:lynx-core:write` in a trusted development checkout
after an accepted source change. None of these commands is needed
to open the fictional example or import a local file in your browser.

This is read-only in-memory research planning, not a website
deployment or permission to collect real data, run an LLM, publish
market conclusions, contact publishers, or write to Cloudflare/D1.
The single-file browser UI never uploads your local research notes.
See the [BUILD_10P browser-native input runbook](docs/PART2_LYNX_BROWSER_INPUT_10P.md).

## BUILD_10Q — Guided LYNX evidence entry (offline browser form)

The [standalone LYNX pilot](lynx-pilot/index.html) now offers
**Build research** in its left navigation. Start a fictional or
manually documented local research case, select industry/region and
research angles, then enter source observations, measurements and
disclosure statuses through a guided form. LYNX recomputes the exact
accepted 10K→10L→10M→10N research gaps on every note, without JSON
editing or a local terminal. Restore the original five-task fictional
dashboard at any time.

No original source is downloaded or authenticated. Every publisher
claim, source root, date, number and polarity remains an unverified
operator entry. Suppressed/missing data remain null. The advanced
measurement section preserves unit, geography, reference year,
NAICS vintage, methodology and shared original-family distinctions.
The **Save local JSON copy** control is an explicit optional
download, never automatic persistence.

Open the file via **Download raw** in GitHub and open it in a browser.
This is *not* a hosted LYNX site, live AI analysis, a crawler or
production Cloudflare app. The eighth bundled source module is
`shared/lynxGuidedEvidence.js`, which always defers to the unchanged
original 10K–10N validators; reproducibility is enforced by
`npm run research:lynx-core:check`. New source and DOM safety tests
run in default GitHub CI. See the
[BUILD_10Q guided entry runbook](docs/PART2_LYNX_GUIDED_ENTRY_10Q.md).

## BUILD_10R — Guided human research activity in local LYNX

The [standalone local LYNX pilot](lynx-pilot/index.html) can
now log **human research activity** against its own 10K/10L
evidence-gap queue, without editing source JSON or invoking a
command line. Open **Human activity**, choose **Use current offline
research evidence**, select a P0/P1/P2 task, and report whether
the human deferred it, could not locate evidence, manually checked
a document (1+ claimed citation pointers) or observed conflicting
documents (2+ pointers). All pointers and claims remain entirely
UNVERIFIED. You can update/remove activity and explicitly
**Download local 10M JSON** to save a bounded, reloadable copy.

The new `shared/lynxGuidedHumanReview.js` only builds
accepted original 10M input using the unchanged 10K–10N
validators. The ninth allowlisted module is bundled into the
single downloadable HTML via the existing reproducibility
check. No script fetches cited URLs, approves a source, calls
a model, writes a database, or claims a market conclusion.
Changes to underlying evidence invalidate the previous in-memory
review; click **Use current offline research evidence** to rebind.
A precomputed 10N report cannot be edited without its original
10K/10M input.

The extra original 10M review file is saved only via an explicit
local browser download. This is not a hosted LYNX website.
See [BUILD_10R runbook](docs/PART2_LYNX_HUMAN_REVIEW_10R.md);
source-only tests run with `npm run research:lynx-human-review:test`
and as part of existing GitHub CI.
