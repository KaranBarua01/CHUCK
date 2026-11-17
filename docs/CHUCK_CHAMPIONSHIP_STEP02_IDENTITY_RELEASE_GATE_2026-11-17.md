# CHUCK Championship — Step 02 Identity & Permissions Release Gate
**Date:** 17 November 2026  
**Status:** Source implementation prepared; production schema and identity data NOT changed.

## What has been implemented in source

- \`chuck-data-engine/migrations/championship-002-identity-history.sql\`: two append-only, effective-dated event tables in **existing injcoedb**. Their correction chains replace specific prior events without modifying history.
- \`chuck-data-engine/src/features/championship/identityAccess.js\`: exact identity matching, verified LYNX OTP + live CHUCK organization role resolution, historical SDR→ATL→TL attribution, and record-scope authorization.
- \`chuck-data-engine/tests/championship-identity-step2.test.mjs\`: deterministic SQLite tests covering transfers, correction chains, deactivations, alias conflicts, legacy-unmapped safety, Admin-only read access, Super Admin allowlist, and denied SAGI access for SDRs.

This is the foundation consumed by Step 03's deterministic points ledger and Step 06's authenticated LYNX Championship. It introduces NO public scoring endpoint, NO Slack or Admin Control permission changes and NO automatic QBO score awards.

## Mandatory release sequence

1. **Stop and verify the exact production state**. Step 01 live evidence: 43 org_people, 30 current SDR mappings, 2,009 canonical QBOs, 131 November records; 10 current-month QBOs belong to 3 distinct unmapped email identities; 1,182 historic records from HISTORICAL_TRACKER_BACKFILL_V1 lack date/ATL enrichment. Recheck these aggregates immediately before migration.
2. **Review migration and run full tests**, including foreign keys, all indexes/triggers, and a double-run on an isolated SQLite/D1 test database. Do not assume a GitHub source merge applies it to D1.
3. **Back up injcoedb and record restoration evidence** before applying the additive migration to production. Ensure no concurrent D1 migration or QFR rewriting is underway.
4. **Apply only the reviewed schema** to injcoedb. Confirm both new tables exist and are **empty**. No org_people, sdr_reporting_mapping, account_team_mapping, QBO, OTP, grants or historical records are modified.
5. **Reconcile each of the 3 distinct unmapped November email identities against an authoritative employee identity**, e.g., signed HR/Slack identity or documented correction. Never join by display-name similarity. Use explicit, reviewed, effective-dated identity events for genuine aliases; a user-supplied email is never login proof. If evidence is missing, the identity stays Pending Reconciliation.
6. **Review the authentic SDR-to-ATL-to-TL roster and its effective business dates.** Insert an event only when its past assignment, evidence, approval and date are established. Do not backdate today's \`sdr_reporting_mapping\` or infer a November 1 assignment from current reporting. QBO source ATL names may be corroborating evidence but are not sufficient as employee/member-ID assignments by themselves.
7. **Corrections are append-only.** To correct an existing event on the same effective date, insert a new event with \`supersedes_event_id\` referencing its prior event. To record a transfer, insert a new ASSIGN event with a NEW effective date. UNASSIGN ends attribution for subsequent dates. Never update or delete events.
8. **Verify replay and authorization** before enabling new surfaces. One SDR's Nov 12 points must retain the old Constructor after a Nov 15 transfer. Old/unknown rows remain unattributed. SDR cannot retrieve individual SAGI calls or others' QBO details. ATL/TL records are scoped by historical membership. Ordinary Admin may view authorized reports but cannot change mappings/roles. Only two explicitly approved Super Admin identities can perform sensitive personnel changes, using existing audited Admin Control workflow.
9. **Do not activate scoring** until Step 03's append-only points ledger, double-source equivalence, unique source identity and correction/reconciliation tests pass. Current Management Insights' broad NDA/RFQ counts are NOT the Championship's verified-point count.
10. **Fail safely:** missing tables, unverified OTP, inactive CHUCK identity, conflicting aliases/history, missing ATL/TL and stale data return pending/denial, not a guessed employee or team.

## Data protection

- \`org_people\` remains the authoritative current operational role; LYNX OTP \`role\` is only older identity metadata and must never overwrite it. The administrative role is a separate verified grant.
- An identity alias is strictly a historical QBO attribution aid, never an authentication mechanism.
- The policy module must be invoked only from server-side trusted code using a verified OTP session and DB-fetched record/membership IDs. Client-submitted roles, team IDs or account owner arrays are NEVER authorization inputs.
- Historical events cannot be edited in place. All manual creation must be owner-reviewed, independently evidenced and traceable.
- No production grants or feature flags change as part of the schema stage.

## Minimum acceptance checklist

- [x] Historical source tables and permission model implemented in code.
- [x] Negative and transfer test scenarios authored and included in Data Engine checks.
- [ ] GitHub CI and deployment dry-run pass for this change.
- [ ] Reviewed backup and additive migration applied to D1.
- [ ] Three unmapped current-month identities individually verified and reconciled.
- [ ] November effective-date roster verified and ingested with evidence.
- [ ] Authenticated production route wired to the policy, probed for self/team/other denial.
- [ ] No unauthorized endpoint leaks client, QBO or SAGI details.
- [ ] Step 03 scoring reads ONLY verified historical attribution, not today's mapping.
