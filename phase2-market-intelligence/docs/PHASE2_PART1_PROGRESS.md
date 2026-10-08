# Phase 2 Part 1 progress (foundation)

This is an implementation estimate, not a claim that Part 1 has passed its release gate.
The authoritative checklist is the reconstructed working specification of 12 codes
CHMI-P1-001 through CHMI-P1-012. Its original 873-line TXT was not available.

## Current checklist

| Task | Focus | State | Remaining acceptance work |
| --- | --- | --- | --- |
| CHMI-P1-001 | Mission and scope | Versioned scope and request contract prepared | Human acceptance and additional case coverage |
| CHMI-P1-002 | Isolate Phase 1 | Mostly complete | Production regression / baseline release evidence |
| CHMI-P1-003 | Roles and API contracts | Single-operator ownership and authorization rules implemented | Signed LYNX requester identity and real role issuance not yet active |
| CHMI-P1-004 | Jobs and review workflow | State guard and conditional cancellation implemented locally | Live transaction tests and independent reviewer workflow |
| CHMI-P1-005 | Source registry policy | Draft policy implemented | Publisher-specific live approvals, D1 approval storage and collector wiring |
| CHMI-P1-006 | Search playbook | Preview implemented | Engine-specific operators, approved-source targeting, collection gating |
| CHMI-P1-007 | Market and signal taxonomy | First version implemented | Industry aliases, long-tail cases and LLM persistence |
| CHMI-P1-008 | Evidence and provenance | Partial | Claim-level validation, evidence policy, capture lifecycle |
| CHMI-P1-009 | D1 migrations | Live authenticated D1 readiness passed | Further schema constraint/integrity and end-to-end job checks |
| CHMI-P1-010 | Authorization and audits | Owner-scoped read/cancel and atomic cancellation audit implemented | Signed multiuser identities, role assignments and tamper evidence |
| CHMI-P1-011 | Quotas and stop controls | Partial | Fetch/model reservation paths and usage-based gates |
| CHMI-P1-012 | Release gate and handoff | CI and authenticated D1 test passed, token rotation user-confirmed | New security-suite CI and live acceptance, release handoff |

## Scoring

Approximate Part 1 completeness: **78%** including the v0.1.5 proposed security controls,
verified live D1 readiness, and versioned scope/API contracts. This remains an engineering estimate,
not simply the number of created files or whether a Worker exists.
Phase 2 as a whole should not be described as 78% complete: Part 1 is only
approximately 30% of the full three-part program. Rough total completion by
original scope weighting is **~23%**, with Parts 2 and 3 not yet implemented.

## Gates that remain closed

* Authenticated live D1 table-name readiness passed (8/8); detailed schema/transaction acceptance still open.
* No approved sources and no outbound crawling.
* No Workers AI inference or thesis publication.
* API v0.1.3 deployed; health 200, unauthenticated private-route 403 and authenticated database-readiness passed. Collector/analyst and LYNX remain inactive.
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
- The deployed API is still v0.1.3; Part 1 remains unfinished until this source revision passes CI and is independently reviewed.
