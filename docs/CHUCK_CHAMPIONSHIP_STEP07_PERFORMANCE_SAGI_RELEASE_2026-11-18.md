# CHUCK Championship — Step 07 Performance & SAGI Intelligence Engineering Handoff

**Date:** 18 November 2026  
**Master plan milestone:** Step 07 — Personal, Team & SAGI Performance Intelligence  
**Branch relationship:** CHUCK Step 07 stacks onto Step 06 CHUCK PR #172; LYNX Step 07 stacks onto Step 06 LYNX PR #88. Do **not** merge Step 07 directly into main while Step 06 is open.  
**Authority:** original attached "CHUCK Championship + COO Intelligence — 10-Step Master Implementation Plan v1.0," Step 07 acceptance; Data & Rules Contract v1 Step 01; Steps 02–06 governed verified identity and immutable points.

## Delivered source components

### Existing CHUCK Data Engine (no new Worker or D1)

- \`src/features/championship/sagiDisposition.js\`: strictly versioned fixed SAGI disposition taxonomy. No Answer, Busy, Voicemail, Connected/Engaged, Not Interested, Wrong Contact, Invalid Number, Callback and Unknown. Unknown/Unmarked counts remain in denominators.
- \`migrations/championship-007-sagi-identity-events.sql\`: **additive schema only**, with exact workspace-specific source SDR label, effective date, independently verified CHUCK member ID, reviewer, evidence reference, LINK/REVOKE event; no employee or client seeds. The migration is NOT applied by source merge. Name matching without a verified event is prohibited.
- \`src/features/championship/performanceRead.js\`: scoped verified Driver QBO mix, month/day series, productive days, bounded seven-day observed momentum, approved-target calendar trajectory, **CHUCK-intake-only** approval outcomes and manager-only exact-evidence-mapped SAGI aggregates. Historical dated membership constrains manager reads *before* aggregation; unverified names never appear as zero-call employees.
- \`src/features/championship/performanceGateway.js\`: read-only \`POST /v1/private/championship/performance\`, independent session identity validation in the CHUCK principal resolver and internal-token boundary, all three feature switches required. No writes, no raw SAGI calls.
- Feature flag \`CHUCK_CHAMPIONSHIP_PERFORMANCE_ENABLED=false\` until independently reviewed release. Both pre-existing CHUCK Championship identity and dashboard flags must also be active.

### LYNX (no new frontend host)

- \`src/integrations/lynx-otp/championship-performance.ts\`: strict response allowlisting, signed ledger daily and kind total reconciliation, manager-only SAGI validation, source clock and outcome controls, no arbitrary upstream personal or client fields forwarded.
- Existing revocable OTP gateway registers \`GET /api/lynx-auth/championship/performance?month=YYYY-MM[&member=<verified-member-id>]\`. Identity, reporting authority and administrative role are resolved server-side; session rate limiter applies.
- \`src/features/championship/performance-page.tsx\`: \`/Performance\` dashboard for verified SDR/ATL/TL/Admin views, signed QBO scorecards, actual versus reviewed target, production mix, partial approval decisions, seven-day momentum, historic team production, ATL/TL comparison, manager-SAGI disposition and hourly read, and **parallel** call/QBO trends with no conversion denominator.
- \`LYNX_CHAMPIONSHIP_PERFORMANCE_ENABLED=false\` until after authenticated live validation.
- Legacy publicly readable \`/api/sagi/aggregates\` has been de-identified: it now aggregates by day/hour/controlled disposition, setting workspace to "All Workspaces," SDR to "All SDRs," client field to empty. Client, employee and individual workspace strings never pass through the public projection. The legacy public SAGI page continues to receive count/time buckets.

## Canonical metric contract and unknown semantics

| Metric | Canonical denominator/source | Forbidden inference |
|---|---|---|
| Verified SDR production | Signed DRIVER_PRODUCTION +/− ledger entries and source QBO kinds, 10 points per verified QBO | Raw QFR approved rows != scored QBOs |
| Productive day | Business date with positive net verified production after corrections | No call-based activity inference |
| SDR authorized team summary | Exact as-of-season membership and aggregate signed historical ATL Constructor production | Never expose colleague QBO rows, named SAGI call records, or infer complete team roster/headcount |
| Intake approval rate | CHUCK intake Approved / (Approved + Rejected), explicitly scoped to intake only | Cannot describe as consolidated QFR + CHUCK approval |
| Target gap | Verified current SDR roster + versioned monthly target and approved daily workdays | Never assume day-by-day target without approved workday calendar |
| Observed momentum | Two separate seven-calendar-day verified production windows, when both complete within the month; future seasons emit NOT STARTED | Not a workday forecast or personal employee quality judgement |
| SAGI mapped outbound | Exact normalized source name and workspace after dated evidence-reviewed link and historical ATL/TL scope | No fuzzy text association or current-roster backfill |
| SAGI outcome coverage | Known disposition count / total **verified mapped** outbound calls, with Unknown/Unmarked retained | Missing workspaces and unmapped employees are not denominator-zero activity |
| Activity vs production | Independent separate SAGI-source local day and Chicago QBO achievement date charts | No call-to-QBO conversion without independent call↔opportunity evidence |
| Coaching diagnostics | Source coverage gaps and verified-target projection only | Cannot automate employee disciplinary/quality decisions |
| TL department efficiency / workload imbalance | Explicitly UNKNOWN until full active workforce roster plus approved day/hour denominators are certified | Do not rank individuals by inferred productivity, workload, call-to-QBO rate or unverified employment risk |

### Current production audit (read-only, 18 Nov 2026)

- SAGI stored calls: **247,615** across **33 workspaces**, **243,465 outbound**; 43 distinct nonblank source SDR labels.
- Most frequent outbound dispositions: No Answer **112,603**, Unmarked **90,048**, Voicemail **19,925**, Voice Mail **5,070**, Wrong Number **5,025**, Connected **2,705** (snapshot; counts change as ingestion proceeds).
- Existing SAGI mapping table links workspaces to accounts, NOT source SDR names to verified member IDs. This prevents claiming valid individual call metrics today.
- Previously audited production Championship tables contain zero signed awards, zero effective-dated memberships and zero season events. They are **not** populated by these branches.
- Never use source-name similarity to assert a member's calling volume or a call-to-QBO conversion rate.

## Access contract

| Verified principal | Allowed |
|---|---|
| SDR | Own verified QBO mix, own approved target/pace, authorized production-level team view; NO SAGI individual details |
| ATL | Historical ATL-scoped production and independently exact-linked SDR calling *aggregates* and inspected current-team member |
| TL | Historical TL-scoped production, ATL Constructor comparisons, verified-team SAGI calling aggregates |
| Ordinary Admin | Authorized global **read only** as currently approved; cannot alter roles or links without separate Super Admin governance |
| Super Admin | Same read model, regardless of unrelated unactivated write permissions |
| Unknown/disabled OTP employee | 401/403; no data |
| Feature disabled | 404; no data |

No endpoint returns individual SAGI call IDs, numbers, client/contact data, unverified source SDR labels or employee roster inferred from missing records. Response headers disable caching.

## Deployment and acceptance gates (not yet satisfied simply by PR)

1. CHUCK and LYNX Step 06 PRs are independently regression-validated, merged and (when authorized) deployed with original mutation flags off.
2. Both Step 07 branch test suites pass on the **final SHA** with full Worker and LYNX TypeScript builds; include synthetic exact-mapping and cross-team denial regressions.
3. Separate D1 migration approval and backup; apply \`championship-007\` through the existing governed migrations process. Do not insert source labels/member IDs as part of migration itself.
4. Admin-reviewed independent source-name→member evidence links (effective dates and same-workspace disambiguation) and dated memberships are loaded in a separately audited workflow. Only then can ATL/TL individual SAGI aggregates become valid.
5. Production Workers deployed through normal release pipeline; verify no server-only tokens leak to browser; smoke-test SDR, ATL, TL, Admin and denied identity. BOTH Worker's Step 07 read switches stay false until read access is verified.
6. Confirm anonymous SAGI consumer still works with anonymized disposition labels and no named client or employee leakage.
7. Confirm production published Championship ledger has certified award events or show no-score states transparently. An empty ledger may produce an empty/provisional production UI; it is **not** an operational championship.
8. Show rate, employee judgement, staffing utilization, forecast and call-to-QBO conversion remain explicitly UNKNOWN until their independent denominator/evidence contracts are satisfied.

**No source merge performs a deployment, D1 migration, employee mapping write, authorization grant, QBO approval or new verified-scoring award.**

## Step 08 handoff

Step 08 should consume this canonical, privacy-safe read model for cohort/department operational analysis, not recreate SAGI identity matching or production scoring. Any call-to-QBO linkage feature must introduce its own evidence-backed event registry and verification tests first.
