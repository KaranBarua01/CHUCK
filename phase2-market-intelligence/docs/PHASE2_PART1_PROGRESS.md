# Phase 2 Part 1 progress (foundation)

This is an implementation estimate, not a claim that Part 1 has passed its release gate.
The authoritative checklist is the reconstructed working specification of 12 codes
CHMI-P1-001 through CHMI-P1-012. Its original 873-line TXT was not available.

## Current checklist

| Task | Focus | State | Remaining acceptance work |
| --- | --- | --- | --- |
| CHMI-P1-001 | Mission and scope | Partial | Written scope JSON and agreed output contract |
| CHMI-P1-002 | Isolate Phase 1 | Mostly complete | Production regression / baseline release evidence |
| CHMI-P1-003 | Roles and API contracts | API smoke-tested live | Complete internal auth and failure contracts |
| CHMI-P1-004 | Jobs and review workflow | Partial | Live end-to-end job tests and review state transitions |
| CHMI-P1-005 | Source registry policy | Draft policy implemented | Publisher-specific live approvals, D1 approval storage and collector wiring |
| CHMI-P1-006 | Search playbook | Preview implemented | Engine-specific operators, approved-source targeting, collection gating |
| CHMI-P1-007 | Market and signal taxonomy | First version implemented | Industry aliases, long-tail cases and LLM persistence |
| CHMI-P1-008 | Evidence and provenance | Partial | Claim-level validation, evidence policy, capture lifecycle |
| CHMI-P1-009 | D1 migrations | Remote tables, three bindings and live API deployment confirmed | Authenticated read-only D1 schema verification still required |
| CHMI-P1-010 | Authorization and audits | Partial | Per-role/owner enforcement, tamper-safe audit tests |
| CHMI-P1-011 | Quotas and stop controls | Partial | Fetch/model reservation paths and usage-based gates |
| CHMI-P1-012 | Release gate and handoff | CI and public API smoke tests passed | Full high-risk regression matrix, authenticated D1 live acceptance and release handoff |

## Scoring

Approximate Part 1 completeness: **65%** after source-only database-readiness
and migration testing. Estimate based on the engineering acceptance criteria,
not simply the number of created files or whether a Worker exists.
Phase 2 as a whole should not be described as 45% complete: Part 1 is only
approximately 30% of the full three-part program. Rough total completion by
original scope weighting is **~20%**, with Parts 2 and 3 not yet implemented.

## Gates that remain closed

* Eight expected D1 tables are visible in the user-provided Cloudflare Studio screenshot; live schema and Worker access remain unverified.
* No approved sources and no outbound crawling.
* No Workers AI inference or thesis publication.
* API v0.1.3 deployed with health 200 and private-route 403, but authenticated DB connectivity, collector/analyst and LYNX remain unverified.
* The frozen Phase 1 directories and workflows remain unchanged.

## 2026-10-08 evidence

The supplied Cloudflare Studio screenshot shows all eight `chmi_` tables
in dedicated `chph2-mi-db`. This confirms table creation visually;
it does not prove table constraints, emptiness, or a deployed Worker binding.

Source governance code and a deterministic query preview were added in v0.1.2.
None grants permission to crawl until separate source reviews and execution gates exist.

## v0.1.3 readiness update

All three `MI_DB` Cloudflare bindings are visually confirmed. An in-memory D1 integration suite exercises schema readiness, idempotency, cancellation, zero evidence, quotas, and rejection of invalid tokens. A Phase-2-only GitHub workflow runs source checks and Wrangler dry-runs with no deploy or Cloudflare secret usage. API deployment and safe public probes passed. Authenticated D1 readiness is still pending, so Part 1 is not released.

## API-only live deployment — 2026-10-08

- Deploy action: https://github.com/KaranBarua01/CHUCK/actions/runs/37824517731
- Worker: `chph2-mi-api`, code v0.1.3; version ID `221b74be-3f2a-4a8e-92ce-321dd3517ec8`.
- Public health: HTTP 200; private /v1/system/db-status without a bearer token: HTTP 403.
- Tests and Wrangler dry-run passed before deployment; the GitHub deployment job concluded success.
- Scraping and LLM remain disabled by design; no other Worker was deployed.
- Authentication alone does NOT validate D1. User must run an authorized, read-only schema readiness query using their locally held MI_API_TOKEN. See `docs/RELEASE-0.1.3-LIVE-API.md`.
