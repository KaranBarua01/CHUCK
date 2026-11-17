# CHUCK Championship — Step 05 Targets, Allocations and Workday Pace

**Date:** 17 November 2026  
**Master plan:** Step 05 / 10 — Targets & Allocations  
**Release stance:** Engineering and additive schema only. No automatic target values are inserted for any employee, no calendar dates are inferred, no scoring/admin flags activated.

## 1. Contract and units

- **SDR standard objective:** exactly **8 qualifying verified QBOs per calendar month**. This is a versioned *policy default*, NOT an approved employee-specific override.
- **SDR target override:** an authenticated currently responsible ATL (or verified Super Admin) may SET an integer objective of 1–500 for a specified SDR and month; CLEAR restores the standard eight. Each change is an immutable reviewed version.
- **Constructor target allocation:** an authenticated TL may SET an integer QBO objective of 1–500 for an ATL whose historical reporting hierarchy supports the TL, or a verified Super Admin may make an exceptional reviewed allocation. CLEAR makes that Constructor **unallocated**, NOT eight or the sum of its SDR targets.
- **Driver/Constructor production:** exclusively from Step 03 signed \`championship_point_entries\` (Driver vs Constructor buckets) at **10 production points per verified QBO**, incorporating immutable reversals. Target changes do not write a scoring event and never influence Step 04 ranking.
- **Attainment:** verified production QBOs / effective approved target. Report \`null\` (never 0% or 100%) if Constructor unallocated, member/roster unresolved, or invalid target denominator.
- **Remaining target:** max(0, target − verified QBOs). No-show/shows are not numerator modifiers; NDA/RFQ require Step 03 verification.
- **Client/account objectives and Challenge bonuses:** entirely separate; neither affects this target system.

## 2. Effective hierarchy and authority

All mutation routes are **internal-only functions** and require the unforgeable Step 02 verified LYNX OTP principal. Authorization decisions use database-fetched effective-dated history, **not browser-supplied manager IDs, Slack nicknames or today's unverified mapping**.

| Operation | Permitted authority | Evidence required |
|---|---|---|
| SET/CLEAR SDR monthly target | Verified ATL matching the SDR's effective-dated reporting assignment; verified Super Admin override | Approved decision and reason |
| SET/CLEAR ATL Constructor allocation | Verified TL with nonconflicting, proven ATL→TL linkage through effective-dated SDR roster; verified Super Admin override | Reviewed TL allocation and reason |
| APPROVE/WITHDRAW monthly workday calendar | Verified Super Admin | Explicit list of company working dates and approval evidence |
| NON_WORKING/RESTORE individual workday exception | Verified ATL for assigned SDR, verified TL for assigned ATL, or verified Super Admin | Individually evidenced leave/nonworking date |
| View individual target progress | Self, verified current manager in scope, authorized Admin | Existing verified principal; no client/QBO detail disclosure |
| View aggregate service health | Internal service token + separate disabled flag | Only aggregate counts, never member IDs |

Management checks use the effective-dated roster **as of the relevant business date**. If an SDR transfers on November 15, the previous ATL cannot edit their target after the transfer. Earlier November verified production remains credited to the historically responsible Constructor; the individual's monthly goal is not automatically reset.

Managers cannot edit an elapsed, non-finalized month without reviewed Super Admin escalation. Database triggers prohibit ALL target/calendar/exception INSERTs into a FINALIZED month until a reviewed REOPEN event exists. Old target versions are never edited/deleted.

A missing or conflicting effective-dated roster is **not auto-reconstructed**. A Super Admin can record an audited exceptional target, but target attainment remains uncertified when employee attribution itself is unresolved.

## 3. Approved working days and projections

The forecasting model uses **America/Chicago** business dates; no DST-relative 24-hour arithmetic is used for workday membership.

- Only a documented and approved month calendar (\`championship_workday_calendar_events\`) may provide working days. Never infer Monday–Friday, public holidays, leave or days off.
- Individual approved \`NON_WORKING\` exceptions subtract from the approved dates; \`RESTORE\` reactivates an approved company workday. Nonworking dates outside the approved calendar have no effect and cannot be entered through the service.
- **Elapsed** effective workdays include the current Chicago date if it is an approved workday; **remaining** workdays are strictly after today.
- Required pace = remaining verified QBOs / remaining effective workdays. If none remain, required pace is **null**, not infinity.
- Observed pace = verified QBOs / elapsed effective workdays; **simple linear projection** = verified QBOs + observed pace × remaining effective workdays. These are advisory estimates, not guaranteed closes.
- Suppress **all projections** unless the Championship season is OPEN/REOPENED, the roster and target are validated, an approved nonempty workday calendar exists, the latest QFR refresh succeeded within 24 hours and the month has not ended. Already-verified ledger totals remain visible with a stale/freshness label.
- Data that is missing is \`null\` with a precise reason. Never fabricate pace from workdays or source freshness when unavailable.

## 4. Storage and code

Existing Cloudflare Worker **\`chuck-data-engine\`** and existing D1 database **\`injcoedb\`**; no extra Worker, database, paid LLM or new credentials.

**Migration:** \`chuck-data-engine/migrations/championship-005-targets-allocations.sql\`
- \`championship_target_events\`: append-only versioned SDR targets and TL-to-ATL monthly allocations.
- \`championship_workday_calendar_events\`: append-only approved month workdays / withdrawal.
- \`championship_workday_exception_events\`: append-only personal nonworking-date exceptions / restoration.
- Database foreign keys, one root per subject/month, correction chain guards, finalized-month locks and UPDATE/DELETE blockers.
- All tables deliberately start empty; there is NO default SDR-8 row for every employee. The policy default is computed as a rule at read time.

**Modules:**
- \`targetAllocations.js\`: verified manager hierarchy, reviewed target version write, calendar approval and personal exceptions. Internal-only; flags must be true.
- \`targetProgress.js\`: verified ledger production + rules/overrides + attainment + approval/freshness-aware workday pace; individual result restricted to authenticated self/manager/Admin.
- \`targetGateway.js\`: \`POST /v1/private/championship/target-health\` returns **aggregate-only** readiness behind separate server token and default-off flag. No target mutations, employee IDs or client data exposed.
- \`identityAccess.js\`: explicit narrowly scoped permissions. Ordinary Admin read-only; personnel and administrative role mutations remain Super Admin.

**New default OFF flags**:
- \`CHUCK_CHAMPIONSHIP_TARGET_WRITES_ENABLED=false\`
- \`CHUCK_CHAMPIONSHIP_WORKDAY_WRITES_ENABLED=false\`
- \`CHUCK_CHAMPIONSHIP_TARGET_HEALTH_ENABLED=false\`

These do **not** change existing LYNX Admin Control flags, SAGI call data, scoring, Slack intake or the Step 04 calendar.

## 5. Release gates and handoff

- [ ] Dedicated Step 05 tests + existing Step 02–04 regressions + Worker dry-run pass.
- [ ] GitHub PR reviewed/merged.
- [ ] Cloudflare D1 Time Travel recovery bookmark verified **before** additive migration.
- [ ] Migration installed in \`injcoedb\`, verify 3 tables, 6 indexes, 13 triggers, 0 new rows and unchanged QBO/identity/points/season counts.
- [ ] Live Worker flags remain disabled; source merge alone is NOT live Worker deployment.
- [ ] Independently verify three missing November SDR organizational identities and backfill **only documented** dated reporting histories (Step 02 activation gate).
- [ ] Review actual ATL per-SDR target overrides and TL-to-ATL Constructor allocations; do NOT bulk-seed eight for all employees.
- [ ] Review a complete authoritative workday calendar and employee exceptions. Never create holiday/leave assumptions.
- [ ] Prove no cross-team target edit/read access, no ordinary Admin writes, no public member ID leaks and no target → scoring side effects.
- [ ] Controlled authenticated LYNX integration in Step 06, with actual individual target views scoped by server-verified OTP session.

**Status distinction:** Engineering/source + empty schema can be completed in Step 05. Approved personnel targets, working calendars, live attainment and forecasts require real operational evidence and the existing prerequisite gates.
