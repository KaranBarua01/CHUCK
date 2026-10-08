# Phase 2 API contract for future LYNX (v1)

**Live:** `chph2-mi-api` v0.1.3 exposes authenticated endpoints and D1 schema health.
**Not live:** market retrieval, collection, LLM analysis, published conclusions, LYNX UI.

LYNX must use an authenticated **server-side** gateway. Its frontend must
never contain `MI_API_TOKEN` or call the exposed Worker with the
operator token. A single shared operator token is only a temporary
administrative interface, **not** production multi-user authorization.

## Current routes

| Method | Path | Auth | Status / behavior |
| --- | --- | --- | --- |
| GET | `/health` | Public | 200 Worker-only health; no DB verification |
| GET | `/v1/system/db-status` | Server bearer secret | 200 if all 8 expected tables exist, otherwise 503 |
| POST | `/v1/research/jobs` | Server bearer secret | Currently 503 until explicitly enabled; capped/idempotent planned job only |
| GET | `/v1/research/jobs/:id` | Server bearer secret | Reads a planned/research job when present |
| GET | `/v1/research/jobs/:id/evidence` | Server bearer secret | Lists up to 50 evidence entries; none currently collected |
| POST | `/v1/research/jobs/:id/cancel` | Server bearer secret | Requests cancellation; not a generic administrative override |

Unauthorized = 403 when the secret exists, configuration missing = 503.
The raw server secret must not be logged, emailed, exposed in a browser,
or pasted into a chat. Use secret rotation after accidental disclosure.

## Planned extensions (not implemented)

* Authenticated per-user roles, requester identity, and scoped job access.
* Structured signal/evidence/market thesis responses, each with publisher,
  timestamp, citation URL and counter-evidence metadata.
* Research-job polling, audit trail, review/approve/reject flows.
* LYNX may display only reviewed conclusions marked publishable.
* No generic endpoint to submit arbitrary crawl URLs or model prompts.

## Contract stability

JSON request schema: `contracts/research-request-v1.schema.json`.
Runtime validation: `shared/contracts.js`.
Do not silently treat the documentation schema as deployed validation.
Breaking changes require a versioned contract and new tests.

## v0.1.5 future LYNX authorization boundary

Source code now includes an explicit operator-only principal and ownership checks. These are **not deployed yet**. A user-provided HTTP header cannot claim a role or requester ID. Multi-user LYNX integration must introduce a separate trusted, short-lived, signed identity before adding researcher/reviewer/observer assignments. See `docs/AUTHORIZATION_JOB_STATES.md`. Until then, do not pass `MI_API_TOKEN` to the browser.
