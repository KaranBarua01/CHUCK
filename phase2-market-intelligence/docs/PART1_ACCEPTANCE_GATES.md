# Phase 2 Part 1 — Acceptance gates and scope

## Released evidence

* GitHub Actions API-only deployment: [successful run](https://github.com/KaranBarua01/CHUCK/actions/runs/37824517731).
* Three Workers have `MI_DB` bound to the dedicated `chph2-mi-db` (Cloudflare screenshots).
* 8 Phase 2 D1 tables exist (Cloudflare Studio screenshot).
* The user executed an **authenticated GET** to `/v1/system/db-status` on the deployed API.
* Live response: `database: chph2-mi-db`, `schema.ready: true`, `schema.expected: 8`, `schema.missing: []`.
* This establishes live API-to-D1 connectivity **and expected table names**, not verification of every column constraint or business transaction.

**Security follow-up:** On 2026-10-09, the user confirmed that `MI_API_TOKEN` was rotated following exposure in a screenshot. This is user-confirmed, **not independently verified**. No token values were saved in GitHub. Do not include tokens or screenshots containing secrets in commits.

## Scope gate

The versioned scope is `config/market-intelligence-scope.v1.json`.
The request shape is documented in `contracts/research-request-v1.schema.json`.
The runtime validator `shared/contracts.js` is authoritative; the JSON
Schema is a documentation contract and not independently enforced by a JSON
Schema validator.

Industry and regional market signals are in scope. Company lead generation,
personal contact harvesting, unauthorized crawling, and publishing unsupported
conclusions are out of scope for the MVP. Search planning is not source
authorization.

## Gates before enabling API research creation

1. Rotate any potentially exposed API secret and record that it has been done
   without copying it into GitHub.
2. Approve the market-intelligence-only scope and user roles.
3. v0.1.5 restricts operator access to owned jobs; before multi-user LYNX access, add signed requester identities, role issuance and independent review authorization.
4. Test state transitions, concurrency, idempotency, input boundaries and
   per-request operational quotas against live **Phase 2** D1.
5. Keep `PHASE2_INTEL_ENABLED=false` until these pass.

## Gates before enabling the collector (Part 2)

* Approved source registry with publisher/endpoint-specific license, robots,
  rights, permitted URL, redirect protection and retention decisions.
* A separate queue / retry / dedupe design with back-pressure and stop flags.
* Daily and per-source budgets, explicit request caps and dashboards.
* No hidden browser automation, CAPTCHA evasion or paid API use.

## Gates before enabling the analyst (Part 3)

* Read only bounded, attributed evidence from Phase 2 D1.
* Cloudflare Workers AI model cost benchmark against Phase 1 account usage.
* Default-zero quotas, input/output limits, cost stop control and no inference
  until approval.
* Grounded citations, contradictory evidence, confidence limits and human
  review of draft market theses.

## Deployment rules

Phase 1 stays frozen. Neither Part 2 nor Part 3 has an active consumer.
Changes should stay under `phase2-market-intelligence/` except the explicitly
Phase-2-only GitHub validation workflow. The existing Phase 1 deployment
workflow must never be reused.

## v0.1.5 source-only protections

See `docs/AUTHORIZATION_JOB_STATES.md` for owner checks, the guarded state machine and transactional audit pattern. New code is not deployed by this documentation. This source change does not add new database tables or migrations. Production still runs the previously verified API v0.1.3 with job creation disabled.

## v0.1.5 deployed API-only gate

The guarded [v0.1.5 release](https://github.com/KaranBarua01/CHUCK/actions/runs/37829195729) passed 33/33 source tests, an API dry-run, successful upload and live public health plus unauthenticated private-route smoke checks. This does **not** prove signed LYNX identities, permission assignment, or a live authenticated D1 transaction for the new Worker version. Phase 1 remains frozen. Keep all collection and model-call gates disabled.

## 2026-10-09 live D1 acceptance completed

The user supplied a screenshot of a successful *authenticated* API
`GET /v1/system/db-status` using the rotated secret. The v0.1.5 response
confirms `chph2-mi-db`, `schema.ready=true`, `expected=8` and
`missing=[]`. This is sufficient for Worker-to-D1 connectivity acceptance;
it does not prove all D1 constraints or safe job creation/cancellation.

Pure validation of evidence attribution, timestamp, copyright-oriented
excerpt limits, source review requirements and draft coverage was added in
source-only v0.1.6. See `docs/EVIDENCE_PROVENANCE.md` and
`docs/LIVE_JOB_ACCEPTANCE_PROTOCOL.md`. Do not enable collector or LLM.

## 2026-10-09 controlled live synthetic job — accepted by operator script

The operator's authenticated PowerShell run printed the expected `PASS:`
line for one synthetic Phase 2 job, key replay, conflict 409, one-job
budget 429, planned-only job retrieval with empty evidence, cancellation
and idempotent repeat cancellation, and exactly two job audit entries.

The synthetic job ID is `job_95c654b2-9729-4c6a-b042-af0adc27bfef`.
This is live test evidence from the operator, not an independent direct
SQLite row-count examination or an assertion that every D1 constraint is
correct. The seven-minute workflow subsequently completed successfully and
redeployed the disabled Phase 2 API; the final public health step passed.
Final Worker version: `a06ca485-8d6b-4625-ac58-33038b6db2a3`. A direct authenticated acceptance-status
read and independent database accounting remain optional follow-up checks.
See `docs/RELEASE-0.1.7-LIVE-JOB-ACCEPTANCE.md`.

## 2026-10-09 manually verified D1 accounting — PASSED

The operator supplied a Cloudflare D1 Console screenshot of the one-SELECT
inspection of the synthetic job in `chph2-mi-db`. It shows exactly one
synthetic job and one total job, the correct cancelled state and owner,
two expected audit events (one planning, one cancellation), one daily
allowed job, and zero documents, evidence, observations and enabled approved
sources. This independently corroborates the earlier API lifecycle tests.

The operator also confirmed the authenticated post-rollback API acceptance
status is inactive. The guarded rollback GitHub workflow passed.

**This satisfies the single-operator Phase 2 Part 1 foundation live
acceptance checkpoint, not production permission to run collectors or
Workers AI.** Outstanding multiuser identity, trusted publisher approval,
complete schema integrity and AI budget enforcement are separate release
gates. See `docs/PART1_FOUNDATION_HANDOFF.md` for the proposed scope
freeze and handoff.

## 2026-10-09 scoped single-operator Part 1 foundation freeze

The operator approved final verification and freeze of the bounded
**non-executing, single-operator** Part 1 foundation. At source commit
`a600b4139addc4733130c6d3dac5f6349973944b`, GitHub CI run
https://github.com/KaranBarua01/CHUCK/actions/runs/37942797247
passed **65/65** tests, with all three Wrangler dry-runs successful.

The final tests cover in-memory SQLite FK/CHECK/uniqueness, simulated
concurrent cancellation/creation, malformed inputs, forged actor
headers, cross-owner access, budget operation validation, expiration,
Phase 1 isolation and disabled-source defaults. Prior operator-run
live D1/job/rollback/manual D1 Console results remain the production
reference. The one-shot workflows were retired.

**Accepted foundation completion: 100% of explicitly scoped Part 1.**
Not a claim that the wider original specification, LYNX signed identity,
multi-user reviewer issuance, real remote D1 concurrency, approved
publisher scraping or enforceable $5 billing limits are complete.
No main merge, production API redeploy, collector/analyst activation,
or database migration occurred as part of this freeze.
