# CHUCK Canonical Operations — Stage 1 audit and migration contract
Date: 2026-11-19. Scope CAN-101–CAN-108. This is a shadow schema: current source writes and authorization remain unchanged.

## Live source baseline at Stage 1 planning
- `user_registry`: 51 permanent users; `org_people`: 44 current operational people.
- `client_registry`: 56 registered account keys; `account_team_mapping`: 56 active rows.
- `sdr_reporting_mapping`: 30 active rows; 4 source rows have identical SDR and ATL IDs and must NOT become self-manager links.
- All 44 people and all 56 accounts currently resolve their registry keys.
- Five owner slots: verified ATL 44; verified COE 51 and unresolved COE 3; verified APM 19 and unresolved APM 27. SDR/PM slots are not populated in the current sample, but remain modeled.
- 31 operational manager references resolve to `user_registry`; some identify OTP-only people without `org_people` profile.
- Eight existing operational roles across SDR, COE and APM teams. Access grants stay in their separate LYNX/Admin tables.

## Schema decisions
- Extend the two registries with nullable, observed-now human profile and active fields; OTP-only verified users never auto-receive operational employment status or roles.
- Create `user_role_assignments`, `user_reporting_lines`, `client_team_assignments` with numeric foreign keys, unique open-ended scoped assignments and nullable historical effective starts.
- Retain source names, labels, Slack IDs, profile evidence and review exceptions. Do not invent backdated effective_from values, aliases, role grants or historical managers.
- An ATL-level self-row in SDR compatibility mappings is **not** a true reporting link: classified for review.
- Do not alter `org_people`, `account_team_mapping`, `sdr_reporting_mapping`, their triggers, Admin/Super Admin policies, CHUCK Championship or QBO identifiers.
- SAGI remains excluded. In particular, `sagi_workspace_label` / `sagi_api_key_ref` continue living in the old account mapping until Stage 3 and must remain accessible to existing viewers.

## Confirmed code dependencies (not yet cut over)
| Consumer | File | Legacy dependency |
| --- | --- | --- |
| Core organization CRUD | `chuck-automation/src/data/db/organization/store.js` | Reads/writes all three source tables |
| Mapping Slack admin | `chuck-automation/src/features/admin/mapping/commands.js` and its handlers | CRUD roles and client owners through old store |
| CHUCK QBO intake | `chuck-automation/src/features/qbo-intake/store.js` | Uses derived ATL/TL mapping |
| COE Cleaner scope | `chuck-automation/src/features/coe/cleaner/preparation.js` | Joins `account_team_mapping` and `org_people` to numeric registries |
| Today's operational reports | `chuck-automation/src/scheduling/parallelReports.js` | Legacy name and authorization joins persist |
| Canonical ID resolver | `chuck-automation/src/data/db/identity/readOnlyResolver.js` | Stage 1 joins still read legacy views |
| LYNX Admin Control | `lynx/src/integrations/lynx-otp/admin-control-read.ts` | Reads all three legacy tables |
| SQLite views/triggers | `injcoedb.sqlite_master` | Multiple active objects still reference source tables |

## Later stages: mandatory before table retirement
1. Migrate **all** organization reads/writes and audit/permission decisions, including LYNX server-side routes, not just display queries.
2. Migrate dependent SQL views and registration triggers; remove legacy trigger reliance after new canonical onboarding transaction is proven idempotent.
3. Preserve source-only SAGI configuration independently without SAGI numeric ID mapping or access changes.
4. Compare role/team/client scope, counts and report parity; perform security tests including role promotion, Super Admin-only operations, inactive sessions and account reassignment.
5. Archive old mappings, wait through a complete operational cycle and prove zero live references before physical deletion.

## Acceptance and exclusions
- Every source employee with known Slack identity maps to one canonical user.
- Every source account maps to one canonical client. One mapped account is NOT necessarily one deduplicated legal business.
- Every verified current operational role is copied; each non-self, resolvable reporting line has a numeric FK.
- Every unresolved owner remains in `canonical_migration_exceptions`.
- `v_canonical_stage1_coverage` and `v_canonical_stage1_exceptions` are for inspection, not authorization.
- **This stage does not switch production operations or make new tables authoritative.**
