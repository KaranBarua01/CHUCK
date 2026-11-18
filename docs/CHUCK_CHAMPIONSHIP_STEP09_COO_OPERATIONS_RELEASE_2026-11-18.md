# CHUCK Championship Step 09 — Team Principal & COO Operations Control

Date: 18 November 2026. Source: CHUCK Championship + COO Intelligence 10-Step Master Implementation Plan, Step 09.

## Delivery boundary

The roadmap demands an **actionable operational control system**, not just dashboards:
- ATL cockpit: team performance, verified targets, SDR drivers, SAGI and coaching/recovery actions.
- TL cockpit: department objective, verified ATL comparison, bottlenecks, forecast risk and intervention oversight.
- Evidence-gated COE/APM/PM client execution and meeting follow-ups.
- A managed issue queue: **Detected → Reviewed → Assigned → Actioned → Resolved**, with observation, source proof, owner, priority, due date, actor, status and preserved before/after evidence.
- Diagnostics remain **investigation prompts, not unsupported judgments about employees**.
- A manager must be able to explain an issue, assign an intervention, and demonstrate follow-through.

This is built on the EXISTING CHUCK Data Engine, LYNX frontend, Cloudflare D1 injcoedb, Step05 targets, Step07 performance/SAGI and Step08 Client360. No new Worker, D1 database, GitHub repo or LLM.

## CHUCK backend

- Migration: chuck-data-engine/migrations/championship-009-ops-control.sql
  - One unseeded immutable event table, championship_ops_events.
  - One initial case per case ID; unique request ID and predecessor.
  - D1 trigger enforces legal state transition, fixed scope/category/provenance, no forks or stale predecessor, same owner/due after assignment.
  - UPDATE and DELETE forbidden. Reversible corrections and reassignments require separately designed governance, not silent mutation.
- Business service: chuck-data-engine/src/features/championship/opsControl.js
  - Validates verified OTP-linked org identity and current role.
  - Uses existing Step08 authorizedClient360Accounts mapping for COE/APM/PM clients.
  - Uses Step05 effective-dated ATL→TL evidence; a job title alone never grants another ATL's cases.
  - Returns only account-scoped cases and allowed current action owner choices, with stage history.
  - Ordinary Admin can read but not mutate. Step09 operations write authority for the Super Admin overlay is restricted to the designated owner ID only.
  - Mutations are manual, source-referenced, immutable, version-checked and request-idempotent.
  - A verified assignee records ACTIONED, a distinct authorized manager records RESOLVED; no self-attested closure (except designated Super Admin owner override).
  - Target/SAGI and Client360 summary panels use existing protected readers ONLY when their separate release flags are enabled and sources are certified. No automatic issue writes and no fabricated activity-to-QBO conversion.
- Existing worker routes:
  - POST /v1/private/championship/operations — scoped read, internal secret.
  - POST /v1/private/championship/operations/action — separate audited write gate, internal secret.
- Release config flags default OFF:
  - CHUCK_CHAMPIONSHIP_OPS_ENABLED=false
  - CHUCK_CHAMPIONSHIP_OPS_WRITES_ENABLED=false
  - additionally requires CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED=true
- Regression: chuck-data-engine/tests/championship-ops-step9.test.mjs in check:two-worker.

## LYNX frontend

- Server projection: src/integrations/lynx-otp/championship-ops-control.ts
  - GET /api/lynx-auth/championship/operations?month=YYYY-MM
  - POST /api/lynx-auth/championship/operations/action
  - Both require a live revocable OTP session, per-session rate limits and independent CHUCK role/row scoping.
  - State-changing POST requires verified same-origin Origin and JSON. The browser cannot nominate its own role, actor or access grants.
  - Strict projection strips arbitrary source fields; neither raw SAGI logs nor private QFR contacts are forwarded.
- UI: src/features/championship/ops-control-page.tsx
  - /TeamPrincipal and /COOControl protected routes, linked from existing Operations Hub.
  - Verified cockpit evidence status; team/ATL and client source panel; open/overdue/resolved action counts; filterable case queue; entire immutable history.
  - Create, review, assign from verified owner dropdown, mark actioned with after-evidence, independently resolve; all gated.
- LYNX config flags default OFF:
  - LYNX_CHAMPIONSHIP_OPS_ENABLED=false
  - LYNX_CHAMPIONSHIP_OPS_WRITES_ENABLED=false
  - also requires LYNX_CHAMPIONSHIP_IDENTITY_ENABLED=true
- Tests: tests/championship-ops-bridge.test.mjs included in both LYNX GitHub CI workflows and the native Cloudflare Workers Build command.

## Verified production preconditions from 18 Nov 2026 read-only audit

- CHUCK signed Championship ledger: **0 awards, 0 points**. Historical approved roster events: **0**. Target allocation events: **0**. No honest signed team or target forecast available yet.
- Client360 alias, opportunity and threshold evidence rows: **0**. Step08 read flag is currently disabled. Do not treat raw client QFR rows as certified Client360 production.
- LYNX OTP D1 currently accepts only SDR/ATL/TL and has **zero linked COE/APM/PM identities** (13 active department employees). COE/APM/PM cannot use Step09 until a separate tested role-schema migration and verified OTP onboarding. Do NOT impersonate them as SDR.
- Existing CHUCK identity overlay recognizes a legacy second Super Admin, contrary to the requested single owner. Step09 adds an owner-only *write* guard, but a separate audited remediation must remove the legacy second privilege from **all** previous endpoints. Do not claim global super-admin exclusivity yet.
- Ordinary Admin remains read-only, regardless of its underlying COE/APM role.
- No invented historical attribution, default high-risk classifications, automatic assignments, sourced-but-unverified team scores, or silently guessed account identities.

## Verified source-control and Cloudflare release (18 November 2026)

- CHUCK PR 175 merged into main commit 094f5de0a60c95f778a258c38a71d2fde37284f5. Cloudflare Workers Build 61cb4259-a358-4977-88cf-51e670148a74 PASS including Step09 D1/action security tests. Production Worker Version a4f4e70b-9eaa-4b35-9001-fd536001214a, deployed to 100% in deployment cb1c98ca-a356-42f7-8038-73a453a4ebb1.
- LYNX PR 91 merged into main commit 70aebd06501116711d630cdc6e57e49d3f07a2c5. Cloudflare Workers Build 74fcd8b3-db21-4b94-8669-4273da600b11 PASS including 13 Step09 bridge/privacy tests, existing Championship/SAGI suites, TypeScript/Vite and Wrangler dry-run. Production Worker Version 3a6ca5a6-5006-4f3e-af5a-8b00d22ef329, deployed to 100% in deployment d8d7f4de-0b09-4eae-b3c6-c97d5e016cac.
- A controlled 5% canary preceded the 100% rollout for both Workers. Canary deployment CHUCK 4245b471-bb31-4ae8-982b-fb157a66f565; LYNX 521fca85-7513-40af-9324-4ec8f759afa6. Binding names/types were compared against prior versions with zero losses. Previous code rollback versions: CHUCK 3873e841-235c-4e06-87fd-4e42a47e297e, LYNX 2c4059fe-c3c5-47cf-9d14-5a308dca95c8.
- Production D1 Time Travel pre-migration bookmark 00000637-00000000-00005127-932391c51d478755938726266248795e. Additive migration applied successfully: one championship_ops_events table, four indexes and three order/immutability triggers. Confirmed zero action events; no synthetic operational cases or assignments inserted.
- All four Step09 feature flags are false in active Worker versions, and CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED remains false. No live Championship signed awards, effective-dated roster events or target allocation events are present.
- **Code/schema release completed; operational activation NOT completed.** No real-user authenticated intervention lifecycle smoke test. Departmental OTP identities, independently reviewed source/after-action evidence, target/ledger reconciling data and appropriate read/write permission release remain separate gates. The legacy global second-Super-Admin entitlement remains an independently tracked security conflict, even though Step09 mutation code denies that identity.
## Step09 release gates

1. COMPLETE: GitHub PRs merged and Cloudflare branch/merged-main builds PASS.
2. COMPLETE: Preserved Worker secret count and D1/service binding types checked during code-only rollout.
3. COMPLETE: D1 Time Travel bookmark captured; additive migration, indexes, triggers and empty table verified.
4. COMPLETE: Tested code-only Workers promoted 5% then 100%, feature flags FALSE and prior versions recorded.
5. Separately resolve protected identity/COE account onboarding and actual signed Championship/targets/SAGI source integrity.
6. Independent authenticated ATL, TL, Admin, owner Super Admin and forbidden-scope tests; then separately COE, APM and PM identity and client cases.
7. Prove a full Detected → Reviewed → Assigned → Actioned → Resolved issue with distinct actor and independently verified source/after-action evidence on a controlled pilot.
8. Only then enable the read and write flags separately. Passing the code build alone is NOT operational availability.

Step10 then addresses challenges, Race Control, season closure and production hardening. It does not exempt Step09 from independent action-trace and authorization proof.
