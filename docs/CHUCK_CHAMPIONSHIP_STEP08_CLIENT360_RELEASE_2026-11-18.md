# CHUCK Championship Step 08 - Client 360 & Opportunity Intelligence

Date: 18 November 2026. Existing infrastructure: chuck-data-engine Worker, lynx Worker, injcoedb Cloudflare D1. No new Worker or database. GitHub is the source of truth.

## Deliverables

- Account-scoped Client 360 directory, signed-QBO Meeting/NDA/RFQ mix, time trends, contributors, and approved Meeting records for current COE/APM/PM/authorized Admin.
- Exact source account names or independently reviewed effective-dated aliases; unknown aliases are never guessed.
- An evidence-only linked opportunity model. Meeting to NDA to RFQ exists only when events have an independently approved shared opportunity key. No fabricated conversion rates.
- Exact prospect-email/company recurrence signals marked REVIEW REQUIRED; never automatic duplicate QBOs or repeated-pitch judgements.
- Approved account inactivity thresholds and signed historical baseline only. Missing policy or history returns UNKNOWN rather than a false alert.
- Independent data freshness and reconciliation indicators, strict session-only identity, role scopes, no anonymous client information and no write privileges.

## CHUCK files

- chuck-data-engine/src/features/championship/client360Read.js
- chuck-data-engine/src/features/championship/client360Gateway.js
- chuck-data-engine/migrations/championship-008-client360-evidence.sql (new append-only tables, no seeds)
- chuck-data-engine/tests/championship-client360-step8.test.mjs
- Existing Worker route: POST /v1/private/championship/client360
- Release config: CHUCK_CHAMPIONSHIP_CLIENT360_ENABLED=false, also requires CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED=true.

## LYNX files

- src/integrations/lynx-otp/championship-client360.ts
- src/features/championship/client360-page.tsx
- Existing OTP gateway route: GET /api/lynx-auth/championship/client360
- Protected /Client360 page, with link from Operations Hub to the protected route.
- tests/championship-client360-bridge.test.mjs and existing LYNX CI scripts.
- Release config: LYNX_CHAMPIONSHIP_CLIENT360_ENABLED=false, also requires LYNX_CHAMPIONSHIP_IDENTITY_ENABLED=true.

## Data and identity limitations confirmed 18 November 2026

There are 55 active account-team mappings (53 with COE owner, 46 with APM owner; zero direct PM owner). November has 146 QFR rows, 140 exact current account matches and six unmatched. Championship production ledger has zero signed award events and zero historical rosters, so no genuine verified Client 360 points yet.

The LYNX OTP D1 identity table has a CHECK constraint permitting only sdr, atl, tl; none of 13 active COE/APM/PM people has a matching OTP identity. No Client 360 feature access can be claimed for COE/APM/PM until the OTP schema is separately reviewed and departmental employees are verified and onboarded. Do not represent COE people as SDR or use a client-selected role to authorize anything.

The Step08 additive evidence tables need a separate D1 Time Travel/backup then migration; no alias/opportunity/threshold identity rows should be inserted automatically. Optional approved thresholds, account aliases, opportunity links and source-dated rosters need provenance and reviewed personnel.

## Controlled release gates

1. Commit source and tests to branches and run Cloudflare native branch builds.
2. Only after passing final SHA, merge GitHub PRs, rebuild merged main commits and deploy a code-only canary with flags OFF.
3. Verify secrets, D1 and service bindings, old API paths, rollout IDs and rollback versions.
4. Backup production D1 and apply only independently reviewed additive schema; no production seed/role change.
5. Separately review OTP role schema extension and real COE/APM/PM identity onboarding.
6. Independently verify signed Championship awards, effective-dated team membership and account reconciliation.
7. Authenticated COE/APM/PM/ordinary Admin scope tests, unauthorized client denial, inactive employee denial and SDR individual client denial.
8. Enable read-only Client 360 flags only when dependencies are proven. Never enable score-writing, target-writing, historical backfills, Super Admin expansions or QBO mutation automatically.

A build is not a deployment. A deployed code bundle with disabled flags is not an operational Client 360 release.
