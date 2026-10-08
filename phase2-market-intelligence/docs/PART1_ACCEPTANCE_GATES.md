# Phase 2 Part 1 — Acceptance gates and scope

## Released evidence

* GitHub Actions API-only deployment: [successful run](https://github.com/KaranBarua01/CHUCK/actions/runs/37824517731).
* Three Workers have `MI_DB` bound to the dedicated `chph2-mi-db` (Cloudflare screenshots).
* 8 Phase 2 D1 tables exist (Cloudflare Studio screenshot).
* The user executed an **authenticated GET** to `/v1/system/db-status` on the deployed API.
* Live response: `database: chph2-mi-db`, `schema.ready: true`, `schema.expected: 8`, `schema.missing: []`.
* This establishes live API-to-D1 connectivity **and expected table names**, not verification of every column constraint or business transaction.

**Security follow-up:** The supplied PowerShell screenshot also contains a
plain-text cryptographic token earlier in the session. If that was configured
as `MI_API_TOKEN`, it must be rotated before any broader access is enabled.
Do not copy token text or screenshots containing secrets into GitHub.
Rotation has **not** been independently verified.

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
3. Add authenticated requester identities and enforce ownership / permission
   checks for research-job reads, cancellation, review, and audits.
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
