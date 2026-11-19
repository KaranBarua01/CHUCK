# CHUCK Canonical Operations Cutover — Stage 3 checkpoint (2026-11-19)

## What was actually verified in production before this release
- Canonical employee/person profile and reporting-manager parity: **0** mismatches.
- Canonical client account keys and active flags: **0** mismatches.
- Client team responsibility drift: COE **3**, APM **27**, SDR/ATL/PM **0**.
- 30 owner reference exceptions arise from exactly three legacy source values:
  - `0` in 11 APM slots: *source placeholder, not a user identity*;
  - `#N/A` in 3 COE slots: *source placeholder, not a user identity*;
  - one unregistered Slack-format ID in 16 APM slots: *not verified through connected Slack workspace; do not infer employee identity or grant ownership*.
- A separate SDR reporting source has one non-SDR compatibility row. Canonical SDR view has **29** rows vs **30** legacy rows; no fabricated SDR self-manager relationship.
- QBO source and canonical QBO views both return **2,043** rows; IDs and client identities agree.
- Old vs canonical **current-email candidate** differs in **486** historical QBO rows, classified as:
  - **431** ATL email candidate, **51** TL, **2** COE, **2** COE_ATL.
  - These candidates are not recorded SDR identities. Canonical historical reports must not silently reattribute them.
- COE Cleaner access scope is exactly equivalent: **51** current authorized user/client memberships in old and numeric canonical sources, zero missing or extra rows.
- There are at least **27 existing SQL views/triggers** referencing old organization mapping tables, plus application code references. Legacy deletion is not authorized.
- Existing `canonical_migration_exceptions` already records **39** pending cases (including other hierarchy exceptions); this Stage 3 migration **does not auto-resolve them**.

## Stage 3A implementation
- `chuck-canonical-operations-stage3-007-evidence.sql`: permanent numeric client key + raw owner source reference snapshots across five responsibilities. Pure reference provenance, not authorization. Includes insert/update/delete compatibility triggers for transitional legacy writes.
- `v_canonical_client_owner_ref_evidence`: distinguishes `VERIFIED_CANONICAL_ASSIGNMENT`, `NONIDENTITY_SOURCE_PLACEHOLDER`, `UNVERIFIED_IDENTITY`, `DIRECTORY_ID_WITHOUT_ASSIGNMENT`, conflicts, blanks and retired source rows. A source string never grants a canonical User ID.
- `v_canonical_historical_account_review`: unresolved QBO label queue, with the COE_MASTER occurrence count as **cross-source textual evidence only**. Never infer legal entity from matching text.
- `v_canonical_stage3_dependency_inventory` / `v_canonical_stage3_owner_cutover_gate`: explicit blockers to deletion.
- `canonicalStage3Readiness.js`: **internal-only read-only** diagnostics. No new public endpoints.
- `CHUCK_CANONICAL_COE_SCOPE_ENABLED` is an independently gated Cleaner scope, enabled only in Automation and Data Engine. Global `CHUCK_CANONICAL_OPS_READS_ENABLED` and `CHUCK_CANONICAL_OPS_WRITES_ENABLED` stay disabled. SAGI, LYNX Admin and historical QBO reports are untouched.

## Exit gates before Stage 3 can be declared complete
1. Validate full employee/client/role and account-owner authorization parity on real production consumers, including Super Admin/OTP security checks and role transfers.
2. Resolve or explicitly approve exclusion of all active non-placeholder owner references. A Slack-format ID with no verification is never provisioned implicitly.
3. Migrate remaining Admin, QFR, QBO, and LYNX reads/writes to canonical-only source (with safe feature-specific rollouts), and classify historical SDR current-email candidates.
4. Preserve SAGI source configuration **without mapping SAGI to numeric IDs**. Existing ATL/TL-only visibility and display must remain unchanged.
5. Scan all source-code, D1 views/triggers and bound services. Prove zero legacy dependencies and an effective rollback procedure (D1 data rollback differs from Worker code rollback).
6. After an operational cycle with parity, archive legacy tables before physical deletion. Do not drop `org_people`, `account_team_mapping`, or `sdr_reporting_mapping` yet.

## Safety
No historical QBO/COE records are rewritten. No Super Admin grants, QBO Response IDs, SAGI data or Championship toggles change. All new raw references are inert evidence and must never be used as permission grants.
