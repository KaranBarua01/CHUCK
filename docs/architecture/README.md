# CHUCK Architecture Reconstruction — Stage 1 Working Index
Captured 2026-11-19. Four audiences: SDR, COE, PM and Management.
Branch: architecture/stage1-deep-audit-20261119 (not merged or deployed).

## Stage 1 outputs and inspection results

1. [56-table live D1 dependency matrix](STAGE1-D1-DEPENDENCY-MATRIX-2026-11-19.md) — snapshot counts, referencing SQL views and triggers, outgoing foreign keys and deployed Worker literal token matches.
2. [Full 56-table business catalog](STAGE1-BUSINESS-DATA-CATALOG-2026-11-19.md) — purpose, source, team-facing consumer and retention/review hypothesis for each table.
3. [Architecture blueprint and source-of-truth matrix](STAGE1-ARCHITECTURE-BLUEPRINT-2026-11-19.md) — live team profiles, protected workflows, authority rules, 39 canonical discrepancies and exact legacy owner-slot counts.
4. [Source module map](STAGE1-SOURCE-MODULE-MAP-2026-11-19.md) — exact identified GitHub files by business operation, duplicated source modules, and remaining runtime evidence gaps.
5. [Historical migration baseline](stage1-migration-baseline.json) — freezes 50 existing migration SQL artifacts by Git blob SHA; includes eight historical Championship migrations.
6. [New-table proposal template](SCHEMA-CHANGE-PROPOSAL-TEMPLATE.json) — mandatory ownership, security, alternative and rollback analysis for proposed additions.
7. [Read-only architecture guard](../../scripts/check-architecture.mjs) — rejects modified historical migration artifacts, new DROP TABLE, new protected original-table writes/DDL, retired Championship references and unreviewed new SQL migrations.
8. [Existing CI job integration](../../.github/workflows/ci.yml) — adds guard to pre-existing PR verification job, not a separate Actions job.

## Four changes (01–04) — completion status

| Change | Implemented | Outstanding |
|---|---|---|
| 01 Dependency mapping | Live D1 56-table inventory; direct SQL view/trigger/FK mapping; bundle token presence; key source modules mapped | Route-level, dynamic SQL, external consumers and Domain Engine source repository |
| 02 Source-of-truth ownership | Documented transitional owner matrix and team roles; proved 39 reconciliation exceptions and owner-slot gaps | Business validation of unresolved references; classify seven registry-only users |
| 03 Permanent architecture design | Defined canonical IDs, shared domain contracts, typed vs JSON decision, audit separation and Stage 4 retirement gates | Stage 2 implementation and final approval |
| 04 Governance/protection | Migration baseline, proposal policy, guard in existing CI on audit branch; foreign-key check passed; recovery bookmark endpoint works; local synthetic guard tests passed | Actual GitHub PR run, protected workflow integration tests, independent export and restore on separate DB |

## Highest-priority facts

- 56 tables: 14 protected originals, 40 newer application, 2 internal.
- 41 views; 44 triggers; 132 indexes.
- All 44 org_people employees resolve in user_registry; 56 client_mapping accounts resolve in client_registry; seven user_registry identities are not org_people members.
- 39 PENDING canonical exceptions, of which 27 are APM owner-reference issues, three COE owner-reference issues and nine reporting/hierarchy issues.
- No SDR or PM owner assignments are populated in the original account_team_mapping, and none exist in the current canonical client_team_assignments. This is a business-model question, not automatic evidence of bad data.
- 50 existing SQL migrations pinned; eight reference historical Championship. Production Championship tables were removed earlier; migration files still exist in source and are treated as historical/grandfathered, not to be rerun blindly.
- Some Cleaner, organizational and QBO reading logic is copied across both Workers. Source duplication can drift even if schema consolidation succeeds.
- Admin full-write gates remain disabled; no full Super Admin grant exists. Seven active lynx.read_all permissions are not a distinct operational team.

## Stage 1 protection statement

**Never modify:** original 14 tables; SQLite/Cloudflare internal tables.
**No disruption:** Cleaner, SDR QBO submission, ATL review/approval, PM meeting outcomes, and transitive dependencies.
**No Stage 4 deletions** until Stage 3 has removed all code and SQL references and verified data, access controls, tests, rollback and historical retention.

No D1 data, production Workers, feature flags, LYNX deployment or database tables were changed in this Stage 1 audit.

## Local guard smoke tests

Executed an isolated Git fixture with node v22:
- Existing pinned migration: PASS.
- Mutation of pinned historical migration: BLOCKED.
- New DROP TABLE against protected source: BLOCKED.
- New CREATE TABLE without proposal: BLOCKED.
- New CREATE TABLE with valid approved proposal: PASS.

This is a smoke test of the guard, NOT an execution of the full protected application test suite.

## Required next decisions by audience

| Audience | Decision |
|---|---|
| SDR leadership | Verify four manager-drift and five other reporting exception semantics without auto-changing hierarchy |
| COE leadership | Resolve or explicitly classify three unverified COE owner references and Cleaner-scoping implications |
| PM/APM leadership | Determine whether 27 APM owner references are valid people, zero placeholders or stale labels; decide if PM should be a per-client role or only per-meeting responsibility |
| Management | Define read-all and owner-only Super Admin policy; approve sources of truth and audit retention |
| Engineering | Identify the remaining dynamic/external consumers; run protected test suites; validate independent backup/restore before migration work |

**Stage 1 is substantially inventoried and governed, but not formally closed until outstanding verification gates are passed.**
