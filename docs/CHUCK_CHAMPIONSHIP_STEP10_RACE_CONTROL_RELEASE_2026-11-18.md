# CHUCK Championship Step 10 — Challenges, Race Control & Production Release

**Engineering implementation date:** 18 November 2026  
**Source of requirements:** CHUCK Championship + COO Intelligence 10-Step Master Implementation Plan, Step 10  
**Source of truth:** KaranBarua01/CHUCK and khalidhumayun99-droid/lynx GitHub main commits, validated through Cloudflare Workers Builds.  
**Existing infrastructure reused:** chuck-data-engine Worker, lynx Worker, D1 injcoedb. No new Worker, D1 database, user identity provider, GitHub repository or LLM.

## Canonical Step 10 rules

1. **Explicit future opt-in:** one SDR invites a verified SDR from a different ATL but the same verified TL; the invitee must accept before the weekly race begins, and no participant may be reserved twice in the same race.
2. **Deterministic contest:** accepted participants compete exclusively on *independently certified live Championship QBO awards* with achievement dates inside that race.
3. **Constructor-only bonus:** a uniquely winning SDR earns **+2 bonus points for that SDR's historically verified ATL**, subject to a reviewed monthly per-ATL cap. Tie = 0. There is no Driver bonus, QBO count change, personal target change, or quality change.
4. **No guessed monthly cap:** the Step 10 plan does not specify a numeric cap. Before any invitation, the designated owner must explicitly approve an even integer per-ATL cap (2–100 bonus points per month), with documented evidence. The approved cap is immutable for that season.
5. **Proof and correction:** signed source/roster snapshots, immutable action records, reviewable disputes; a disputed settlement can be reversed as -2 or zero and only then re-settled against current source evidence. No hidden rewrites.
6. **Race locks:** only after source freshness, eligible QFR candidate reconciliation, signed point-ledger consistency, verified settlement of accepted challenges and resolved disputes. Chronological weekly locks freeze scoring INSERT into locked week. A late QBO that changes a previously settled result **blocks** lock; a reviewed correction is required.
7. **Season close and Hall:** Step04 finalization now includes Step10 weekly lock/reconciliation gate when the schema is installed. On finalized season, independently certified Hall of Fame snapshots combine Constructor QBO production points plus separately capped challenges; Driver winners use production only. Ties are joint ranks; no arbitrary winner.

## Technical implementation

**CHUCK backend**
- \`chuck-data-engine/migrations/championship-010-race-control.sql\`: nine additive source/audit tables (request IDs, caps, challenges, week participants, decisions, result corrections, disputes, race locks, Hall) with immutable triggers and D1-level participant uniqueness, winner verification, result/rollback checks and cap protection. No live seed/mutation.
- \`chuck-data-engine/src/features/championship/challengeModel.js\`: evidence-only race board, role-scoped challenge reads, verified historical opponent eligibility, signed bonus ledger and finalization preflight.
- \`chuck-data-engine/src/features/championship/challengeActions.js\`: append-only transactional command handler; explicit owner-only cap/race/season/Hall, TL-or-owner settlement; participant-only acceptance; recorded reviewed disputes and corrections.
- \`chuck-data-engine/src/features/championship/challengeGateway.js\`: private service token, strict body schemas and sanitized response.
- Existing \`src/data-engine-worker.js\` routes:
  \`POST /v1/private/championship/race-control\` (read);
  \`POST /v1/private/championship/race-control/action\` (write).
- Existing \`seasonLifecycle.js\` enforces mandatory Step10 readiness before finalization in schema-enabled deployments, without hiding the older Step04 test contract.
- Step02 \`identityAccess.js\` promoted-owner allowlist corrected from two identities to designated single owner. The second legacy static allowlist entry is not eligible for Super Admin through Step02.
- CHUCK release flags default **false**:
  \`CHUCK_CHAMPIONSHIP_CHALLENGES_ENABLED\`;
  \`CHUCK_CHAMPIONSHIP_CHALLENGE_WRITES_ENABLED\`;
  \`CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED\`.
  Requires existing identity, season and scoring flags to be individually governed.
- Tests \`tests/championship-challenges-step10.test.mjs\` appended to existing Cloudflare check:two-worker and test:two-worker gates.

**LYNX**
- \`src/integrations/lynx-otp/championship-race-control.ts\`: strict private service binding request/projection. Only authenticated session chooses membership, never browser input. Anonymous/client-person data and invalid bonus/winner totals fail closed.
- \`src/integrations/lynx-otp/gateway.ts\`: OTP-authenticated, rate-limited \`GET /api/lynx-auth/championship/race-control?month=YYYY-MM\`, and same-origin CSRF-restricted \`POST /api/lynx-auth/championship/race-control/action\`; both bind to CHUCK token server-side.
- \`src/features/championship/race-control-page.tsx\` at protected \`/RaceControl\`: race calendar, opt-in invitation, acceptance, result dispute, owner caps/locks/season controls, certified Hall.
- \`src/App.tsx\` reuses existing workspace and Slack OTP route control; Operations Hub includes Race Control entry.
- LYNX release flags default **false**:
  \`LYNX_CHAMPIONSHIP_RACE_CONTROL_ENABLED\` and
  \`LYNX_CHAMPIONSHIP_CHALLENGE_WRITES_ENABLED\`.
- \`tests/championship-race-control-bridge.test.mjs\`: source projection privacy, wrong scope, invalid result, explicit cap and token-only service boundary; included in existing CI/Cloudflare builds.
- LYNX \`gateway.ts\` static Super Admin resolution changed to sole designated owner; prior second full-grant database access is not automatically elevated.

## Verified live-data blockers at start (18 Nov 2026)

- Zero signed Championship scoring awards, zero effective-dated SDR→ATL→TL membership events, and zero approved target events in production. **A complete pilot cannot be certified or a challenge season awarded until the underlying evidence exists.**
- Step08 Client360 and Step09 COO dashboard code are deployed but private feature flags remain off. COE/APM/PM employees are not yet onboarded to LYNX OTP; do not impersonate a different role to bypass this.
- The source specification lacks a numeric bonus cap; it must be deliberately approved and documented, not seeded.
- Legacy user grants and standalone CHUCK Automation authority must be separately verified for single-owner Admin exclusivity. Correcting two application allowlists does not itself prove that all older external workflows and grant records have been remediated.

## Production release/acceptance gate

1. CHUCK/LYNX branch builds and merged-main builds pass native test, TypeScript, Vite and Wrangler validation.
2. GitHub PRs merged; exact committed SHA, Cloudflare Worker version and rollback version recorded.
3. D1 Time Travel bookmark captured **before** migration, then additive Step10 tables/triggers installed with schema/zero-row verification. Do not seed any backdated identity/cap/challenge.
4. Both Workers deployed through monitored code-only canary at 5% traffic, then 100%, with all new Step10 read/write flags false. Existing bindings, secrets and Step01–09 behavior preserved.
5. Resolve verified employee OTP identities, historical team membership, signed QBO source reconciliation, owner-only Super Admin authorization, and operational case source integrity.
6. Controlled future season/weekly challenge pilot: invite, accept, eligible real signed QBOs, independent weekly settlement, +2 Constructor-only cap, tie=0, dispute/correction, race lock and audited finalization.
7. Demonstrate Hall of Fame signed hashes, joint rank retention, no duplicate points, no anonymous/private leaks, and rollback/replay without manual scoring or lost history.
8. Only then enable read scope and then writes separately, restricted to authorized verified roles, backed by an explicit release record and rollback path.

**Status wording:** A successful build, an installed D1 schema and a code deployment are NOT evidence of a finished official pilot. Live signed records and authorized real-user acceptance must be separately demonstrated before describing Step10 as operational.

