# Phase 2 Part 1 progress (foundation)

**Status (2026-10-09): 100% of the agreed, bounded single-operator
non-executing Part 1 foundation acceptance scope is complete and
frozen.** The broader original Part 1 requirements are not all
implemented. This is NOT permission to turn on collection, AI or
LYNX multiuser access.
The authoritative checklist is the reconstructed working specification of 12 codes
CHMI-P1-001 through CHMI-P1-012. Its original 873-line TXT was not available.

## Current checklist

| Task | Focus | State | Remaining acceptance work |
| --- | --- | --- | --- |
| CHMI-P1-001 | Mission and scope | Versioned scope and request contract prepared | Human acceptance and additional case coverage |
| CHMI-P1-002 | Isolate Phase 1 | Passed for isolated Part 1 source and Worker/D1 boundary; unchanged main baseline SHA verified | Future deployments require fresh isolation review |
| CHMI-P1-003 | Roles and API contracts | Single-operator ownership security deployed as v0.1.5 | Signed LYNX requester identity and real role issuance not yet active |
| CHMI-P1-004 | Jobs and review workflow | One live synthetic planned/cancelled job and duplicate/limit checks passed on Phase 2 D1 | Reviewer workflow and full concurrency/integrity matrix |
| CHMI-P1-005 | Source registry policy | Draft policy implemented | Publisher-specific live approvals, D1 approval storage and collector wiring |
| CHMI-P1-006 | Search playbook | Preview implemented | Engine-specific operators, approved-source targeting, collection gating |
| CHMI-P1-007 | Market and signal taxonomy | First version implemented | Industry aliases, long-tail cases and LLM persistence |
| CHMI-P1-008 | Evidence and provenance | Claim-level staging, source metadata and coverage safeguards added in v0.1.6 | Trusted source hydration, rights persistence and capture lifecycle still pending |
| CHMI-P1-009 | D1 migrations | Live 8/8 readiness and manual D1 rows passed; local FK/check/unique suite passed | Full live production D1 constraint and concurrency qualification deferred |
| CHMI-P1-010 | Authorization and audits | Operator confirmed live audit read, one planned plus one cancellation event, and safe retry | Signed multiuser role issuance, tamper evidence and independent D1 audit inspection |
| CHMI-P1-011 | Quotas and stop controls | Part 1 single-job quota, expiry and fail-closed budget-name validation tested | Fetch/model dollar/usage enforcement deferred; operations remain disabled |
| CHMI-P1-012 | Release gate and handoff | 65/65 tests, three dry-runs and scoped Part 1 freeze recorded; live acceptance/rollback/D1 inspection passed | Future production multiuser/collector/reviewer readiness remains separately gated |

## Scoring

**Completion of explicitly accepted Part 1 foundation scope: 100%.**
The earlier 94% was an engineering estimate of a wider set of Part 1
aspirations. Additional broader-scope production identity, full
live D1 concurrency and future external processing controls remain
open and have been deferred explicitly; they are **not** counted as
implemented or as hidden acceptance passes.
Phase 2 as a whole should not be described as 100% complete: Part 1 is only
approximately 30% of the full three-part program. Rough total completion by
original scope weighting is **~28–30%**, with Parts 2 and 3 not yet implemented.

## Gates that remain closed

* Authenticated D1 readiness (8/8), live synthetic-job lifecycle, and user-provided manual Cloudflare D1 one-SELECT accounting passed. Full schema constraint checks remain open.
* No approved sources and no outbound crawling.
* No Workers AI inference or thesis publication.
* API v0.1.7 deployed; operator-confirmed synthetic write/cancel audit, disabled rollback, and private acceptance-status all passed. Collector/analyst and LYNX remain inactive.
* The frozen Phase 1 directories and workflows remain unchanged.

## 2026-10-08 evidence

The supplied Cloudflare Studio screenshot shows all eight `chmi_` tables
in dedicated `chph2-mi-db`. This confirms table creation visually;
it does not prove table constraints, emptiness, or a deployed Worker binding.

Source governance code and a deterministic query preview were added in v0.1.2.
None grants permission to crawl until separate source reviews and execution gates exist.

## v0.1.3 readiness update

All three `MI_DB` Cloudflare bindings are visually confirmed. An in-memory D1 integration suite exercises schema readiness, idempotency, cancellation, zero evidence, quotas, and rejection of invalid tokens. A Phase-2-only GitHub workflow runs source checks and Wrangler dry-runs with no deploy or Cloudflare secret usage. API deployment, safe public probes and authenticated D1 readiness passed. Full Part 1 authorization/release gates remain open.

## API-only live deployment — 2026-10-08

- Deploy action: https://github.com/KaranBarua01/CHUCK/actions/runs/37824517731
- Worker: `chph2-mi-api`, code v0.1.3; version ID `221b74be-3f2a-4a8e-92ce-321dd3517ec8`.
- Public health: HTTP 200; private /v1/system/db-status without a bearer token: HTTP 403.
- Tests and Wrangler dry-run passed before deployment; the GitHub deployment job concluded success.
- Scraping and LLM remain disabled by design; no other Worker was deployed.
- The user ran authenticated, read-only D1 schema readiness successfully: ready=true, missing=[], expected=8. This checks expected table names, not every constraint. See `docs/RELEASE-0.1.3-LIVE-API.md`.

## v0.1.4 source-only controls

Scope and LYNX server-side API contract are versioned in JSON/docs. Source-only tests prevent accidental enabling of the collector, analyst, paid inference, or Phase 1 database bindings. Token rotation is a required follow-up because a generated secret was visible in a user-provided screenshot. This change **does not deploy** v0.1.4.

## v0.1.5 — source-only security and lifecycle increment

- User confirmed `MI_API_TOKEN` was rotated; no token was supplied to GitHub. The rotation is not independently verified.
- Trusted operator identity is assigned only after bearer-secret validation; client role/identity headers are ignored.
- Job reads, evidence reads, and cancellations require verified job ownership (unauthorized requests receive 404).
- Cancellation guards status with compare-and-swap and writes an audit record inside one D1 batch.
- Cancel retries do not duplicate audits, final states are immutable through the public endpoint, and reused idempotency keys with different normalized requests return 409.
- The phase machine defines future collection/analysis/review transitions but **does not expose them as API actions**.
- v0.1.5 source passed CI and was subsequently deployed through a gated API-only workflow. Part 1 still requires live authenticated acceptance and independent review.

## v0.1.5 live release — verified GitHub Actions evidence

- Deployment workflow: https://github.com/KaranBarua01/CHUCK/actions/runs/37829195729
- Release source commit: `6b028e8b12b8ea9319b196603d1441b1dc99b380`
- Cloudflare Worker: `chph2-mi-api`; version ID: `d57fef51-83d9-4fe9-b6e9-0b34423592f4`
- Node tests: 33 passed / 0 failed; API Wrangler dry-run passed.
- Live `GET /health`: HTTP 200, version `0.1.5`.
- Live private `GET /v1/system/db-status` without token: HTTP 403.
- Live private `POST /v1/research/jobs` without token: HTTP 403.
- Authenticated D1 check against **v0.1.5** completed using the rotated token on 2026-10-09 (local): database=chph2-mi-db; ready=true; expected=8; missing=[].
- `PHASE2_INTEL_ENABLED=false`, Collector and Analyst remain inactive, and Phase 1 is unchanged.
- Following verified live D1 and source-only v0.1.6 evidence safeguards, Part 1 estimate is 86% (roughly 26% of full Phase 2); not a production multiuser release.

## v0.1.6 source-only evidence gate

- Added strict, pure evidence/provenance validation for reviewed publisher identity, canonical URL, UTC publication/capture dates, document content hash, bounded excerpts, and claim polarity.
- Added negative tests for unapproved sources, unsafe links, impossible timestamps, long excerpts, fabricated corroboration and lack of independent evidence.
- Review coverage can identify independent-publisher and contradictory-evidence gaps, but it **always returns publishable=false**.
- No collection, database writes, LLM calls or new Cloudflare deployment in this source update.
- Before any live job-write lifecycle acceptance, see `docs/LIVE_JOB_ACCEPTANCE_PROTOCOL.md` and obtain explicit authorization for temporarily enabling `PHASE2_INTEL_ENABLED`.

## v0.1.7 — guarded live acceptance preparation

- The user explicitly authorized a single synthetic-job live Phase 2 D1 test.
- A server-enforced seven-minute acceptance gate with one-job daily quota is staged.
- Only the exact synthetic request with an `acceptance-` idempotency key is admissible; collection/analysis remain disabled.
- Private acceptance-status and job-audit endpoints let the operator verify the test without exposing their token.
- GitHub-only baseline deploy and short-window workflows include safeguards and disabled-configuration rollback.
- **Historical state:** At the time of v0.1.7 preparation no acceptance window was active; a later supervised run successfully created and cancelled one synthetic job. See the live acceptance report.
- Part 1 estimate is now 90% after live acceptance; final rollback/independent D1 inspection and handoff remain.

## v0.1.7 safe API baseline deployed

- Commit `92c394797a4fe5bf53ed2dcaea988b5c75d5bc7c`, GitHub Action https://github.com/KaranBarua01/CHUCK/actions/runs/37832584898.
- Live Cloudflare version `3ce7e689-b00c-43de-b6e2-4179d60dd174` of `chph2-mi-api` only.
- All 49 source tests passed; API build passed; public health v0.1.7 and unauthenticated route rejection passed.
- Root Wrangler config keeps `PHASE2_INTEL_ENABLED=false`, `PHASE2_ACCEPTANCE_MODE=false`, expiry=0 and no queues/cron/AI paths. Collector/analyst and Phase 1 unchanged.
- **Historical baseline:** v0.1.7 had not yet been tested with the rotated operator token at that checkpoint. The later live synthetic-job test passed.

## 2026-10-09 supervised synthetic live job acceptance

- Operator-provided PowerShell output: `PASS: authenticated D1; one planned-only job; replay; conflict; one-job quota; reads; cancel; audit.`
- Synthetic job: `job_95c654b2-9729-4c6a-b042-af0adc27bfef`, terminal state `cancelled`.
- One `job_planned` audit event and one `job_cancel_requested` event returned by the authenticated API. Evidence list empty, plan declares collectionEnabled=false and analysisEnabled=false.
- Guarded run: https://github.com/KaranBarua01/CHUCK/actions/runs/37919353760 — **completed / success**, 2026-10-09 10:51:08 UTC.
- The `Always restore disabled Phase 2 API configuration` and final health-check steps both passed. Final Cloudflare version: `a06ca485-8d6b-4625-ac58-33038b6db2a3`.
- The workflow redeployed `PHASE2_INTEL_ENABLED=false`, `PHASE2_ACCEPTANCE_MODE=false`, zero start/end timestamps; the user subsequently confirmed authenticated `acceptance.active=false` and `expiresAt=null`.
- User supplied no token value in the output; asterisks indicate hidden prompt input.
- No collector/analyst deployment; no approved source fetch or inference path in Part 1.

## Final audit follow-up — read-only D1 check

- User confirmed restored API acceptance `active=false` and `expiresAt=null`.
- A one-SELECT read-only query, restricted to the dedicated `chph2-mi-db`,
  has been added under `db/queries/0001_live_acceptance_readonly.sql`.
- A guarded GitHub Actions workflow validates the synthetic job's final state,
  exactly two scoped audit events, zero documents/evidence/observations,
  zero approved enabled publishers, and accepted daily job count.
- Historical status: automated remote D1 check failed before result validation; the later manual Cloudflare D1 Console screenshot passed the same SELECT.

## 2026-10-09 independent D1 audit status

- The read-only audit query and tests passed 51/51 tests; CI no-deployment
  validation: https://github.com/KaranBarua01/CHUCK/actions/runs/37922700307
- Live GitHub D1 query run 37922700436 failed during Wrangler remote
  execution, before result validation. No documented cause was established.
- User's private authenticated acceptance check is confirmed inactive, and the later manual Cloudflare D1 Console inspection passed.
- Cloudflare D1 Studio manual one-SELECT fallback is documented in
  `docs/D1_READONLY_INSPECTION.md`.
- Part 1 foundation estimate is now 94% after the operator's manual D1 inspection and documented handoff preparation. Do not claim a signed multiuser production release or enable crawlers/AI.

## 2026-10-09 D1 Console screenshot acceptance

- One row returned for `job_95c654b2-9729-4c6a-b042-af0adc27bfef`, requester `phase2-operator`, state `cancelled`, cancellation flag `1`.
- Exactly one synthetic and one total Phase 2 job; two audit events, split one planning and one cancellation.
- Job evidence, job observations, all documents, all evidence, all observations, and approved enabled sources were all `0`.
- Daily new-jobs allowance count `1`.
- **PASS — manual operator-provided D1 Console SELECT screenshot**.
  The earlier automated Wrangler run remains a failed tooling attempt, not a D1 result failure.
- See `docs/D1_READONLY_INSPECTION.md` and `docs/PART1_FOUNDATION_HANDOFF.md`.

## 2026-10-09 final 65-test source freeze (most recent authoritative status)

- **65/65 source tests passed** and Wrangler dry-runs for API, Collector
  and Analyst passed at commit `a600b4139addc4733130c6d3dac5f6349973944b`.
- Added comprehensive local FK, CHECK and unique constraint coverage,
  serialized concurrent job/cancellation regression checks, identity
  isolation, bad-body and quota negative tests.
- Corrected an actual non-string budget operation validation gap in
  Phase 2 source only; **this is not yet deployed**. The public API
  v0.1.7 remains disabled.
- Retired previous acceptance and failed remote D1 audit workflows
  through hard `false &&` job guards; neither can reopen a window
  through its historical one-shot commit trigger.
- Checked root Git tree: Phase 1 Workers, Phase 1 workflows, and
  the `main` baseline commit are unchanged.
- **Freeze accepted** for the narrowly scoped single-operator,
  non-executing foundation only. Future signed LYNX identity,
  source permissions, live D1 stress tests, crawling and paid
  inference are separate release gates, not declared done.
- Full test matrix: `docs/PART1_FINAL_VERIFICATION.md`.
  Machine freeze record: `config/part1-foundation-freeze.v1.json`.
