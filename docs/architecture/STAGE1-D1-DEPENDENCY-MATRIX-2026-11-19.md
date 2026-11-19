# CHUCK — Stage 1 live D1 dependency inventory

> Read-only production scan captured **2026-11-19**. Includes all 56 physical tables; Cloudflare-internal `_cf_KV` row count is unavailable. Read/write direction is not inferred from Worker code mentions. Direct SQL view references shown; views referring to other views can add further transitive dependencies.

**Database object counts:** 56 tables / 41 views / 44 triggers / 132 indexes.

| Group | Table | Rows | Business audience | Deployed bundle mentions | Views | Triggers | Outgoing FKs | Disposition |
|---|---|---:|---|---|---:|---:|---|---|
| AI/Backup | `account_team_mapping_atl_backup_20261111` | 52 | Management | no literal references | 0 | 0 | — | Review; not approved for deletion |
| AI/Backup | `chuck_ai_usage_events` | 54 | Management | chuck-automation:3 | 0 | 0 | — | Retain or reconcile |
| Canonical Identity | `canonical_client_owner_source_refs` | 280 | SDR, COE, PM, Management | no literal references | 1 | 3 | client_registry | Retain or reconcile |
| Canonical Identity | `canonical_migration_exceptions` | 39 | SDR, COE, PM, Management | no literal references | 2 | 6 | user_registry | Retain or reconcile |
| Canonical Identity | `canonical_sync_events` | 0 | SDR, COE, PM, Management | no literal references | 0 | 9 | — | Review; not approved for deletion |
| Canonical Identity | `client_registry` | 56 | SDR, COE, PM, Management | chuck-automation:5, chuck-data-engine:1 | 11 | 10 | — | Retain or reconcile |
| Canonical Identity | `client_team_assignments` | 114 | SDR, COE, PM, Management | chuck-automation:3 | 5 | 3 | user_registry, client_registry | Retain or reconcile |
| Canonical Identity | `client_verified_aliases` | 0 | SDR, COE, PM, Management | no literal references | 1 | 2 | client_registry | Review; not approved for deletion |
| Canonical Identity | `user_registry` | 51 | SDR, COE, PM, Management | chuck-automation:17, chuck-data-engine:2 | 15 | 13 | — | Retain or reconcile |
| Canonical Identity | `user_reporting_lines` | 61 | SDR, COE, PM, Management | chuck-automation:3 | 4 | 6 | user_registry | Retain or reconcile |
| Canonical Identity | `user_role_assignments` | 44 | SDR, COE, PM, Management | chuck-automation:3 | 2 | 3 | user_registry | Retain or reconcile |
| Internal | `_cf_KV` | N/A | System | no literal references | 0 | 0 | — | Never touch |
| Internal | `sqlite_sequence` | 10 | System | no literal references | 0 | 0 | — | Never touch |
| LYNX Auth/Admin | `admin_control_audit_log` | 0 | Authorized LYNX users, Management | lynx:14, chuck-domain-engine:6 | 0 | 2 | — | Review; not approved for deletion |
| LYNX Auth/Admin | `lynx_admin_full_grants` | 0 | Authorized LYNX users, Management | chuck-automation:8, chuck-data-engine:1, lynx:7 | 0 | 2 | lynx_otp_identities | Retain or reconcile |
| LYNX Auth/Admin | `lynx_admin_mapping_action_audit` | 0 | Authorized LYNX users, Management | chuck-automation:7 | 0 | 0 | — | Review; not approved for deletion |
| LYNX Auth/Admin | `lynx_admin_mapping_write_guard` | 0 | Authorized LYNX users, Management | chuck-automation:1 | 0 | 0 | — | Review; not approved for deletion |
| LYNX Auth/Admin | `lynx_admin_role_versions` | 0 | Authorized LYNX users, Management | chuck-automation:7, lynx:5 | 0 | 0 | org_people | Review; not approved for deletion |
| LYNX Auth/Admin | `lynx_management_read_grants` | 7 | Authorized LYNX users, Management | lynx:2 | 0 | 0 | lynx_otp_identities | Retain or reconcile |
| LYNX Auth/Admin | `lynx_otp_access_grants` | 1 | Authorized LYNX users, Management | chuck-automation:7, chuck-data-engine:1, lynx:11 | 0 | 2 | lynx_otp_identities | Retain or reconcile |
| LYNX Auth/Admin | `lynx_otp_challenges` | 14 | Authorized LYNX users, Management | lynx:14 | 0 | 0 | lynx_otp_identities | Retain or reconcile |
| LYNX Auth/Admin | `lynx_otp_identities` | 38 | Authorized LYNX users, Management | chuck-automation:9, chuck-data-engine:1, lynx:21 | 1 | 4 | — | Retain or reconcile |
| LYNX Auth/Admin | `lynx_otp_sessions` | 14 | Authorized LYNX users, Management | chuck-automation:2, lynx:8 | 0 | 0 | lynx_otp_identities | Retain or reconcile |
| LYNX Auth/Admin | `lynx_qbo_record_grants` | 1 | Authorized LYNX users, Management | chuck-automation:2, lynx:4 | 0 | 0 | lynx_otp_identities | Retain or reconcile |
| Protected Cleaner | `cleaner_removal_grid` | 9 | COE, Management | chuck-data-engine:4 | 0 | 0 | — | Original 14: protect |
| Protected Cleaner | `COE_MASTER` | 318397 | COE, Management | chuck-automation:2, chuck-data-engine:12, chuck-domain-engine:17 | 3 | 0 | — | Original 14: protect |
| Protected Cleaner | `COE_MASTER_DUPLICATE_BACKUP_20261004_V2` | 4 | COE, Management | no literal references | 0 | 0 | — | Original 14: protect |
| Protected Cleaner | `Contact_NA_DB` | 211 | COE, Management | chuck-data-engine:5 | 0 | 0 | — | Original 14: protect |
| Protected Cleaner | `email_directory_grid` | 64 | COE, Management | no literal references | 0 | 0 | — | Original 14: protect |
| Protected Cleaner | `Email_NA_DB` | 5335 | COE, Management | chuck-data-engine:5 | 0 | 0 | — | Original 14: protect |
| Protected Cleaner | `hash_config` | 20 | COE, Management | chuck-data-engine:1 | 0 | 0 | — | Original 14: protect |
| Protected Cleaner | `QBO_NA_DB` | 565 | COE, Management | no literal references | 0 | 0 | — | Original 14: protect |
| Protected Org/QFR | `account_team_mapping` | 56 | SDR, COE, PM, Management | chuck-automation:23, chuck-data-engine:18, lynx:9, chuck-domain-engine:13 | 9 | 11 | — | Original 14: protect |
| Protected Org/QFR | `mapping_audit_log` | 43 | SDR, COE, PM, Management | chuck-automation:10, chuck-data-engine:5, lynx:14 | 0 | 0 | — | Original 14: protect |
| Protected Org/QFR | `org_people` | 44 | SDR, COE, PM, Management | chuck-automation:57, chuck-data-engine:30, lynx:29, chuck-domain-engine:12 | 10 | 8 | — | Original 14: protect |
| Protected Org/QFR | `qbo_records` | 2051 | SDR, COE, PM, Management | chuck-automation:51, chuck-data-engine:15, lynx:15 | 8 | 0 | — | Original 14: protect |
| Protected Org/QFR | `qfr_refresh_runs` | 55 | SDR, COE, PM, Management | chuck-automation:12, chuck-data-engine:11 | 0 | 0 | — | Original 14: protect |
| Protected Org/QFR | `sdr_reporting_mapping` | 30 | SDR, COE, PM, Management | chuck-automation:15, chuck-data-engine:14, lynx:7, chuck-domain-engine:15 | 5 | 4 | — | Original 14: protect |
| QBO/OPS/Reports | `chuck_meeting_ops_events` | 7 | SDR, PM, Management | chuck-automation:2 | 1 | 2 | — | Protect workflow dependency |
| QBO/OPS/Reports | `chuck_meeting_ops_followups` | 7 | SDR, PM, Management | chuck-automation:16 | 1 | 0 | — | Protect workflow dependency |
| QBO/OPS/Reports | `chuck_meeting_ops_stage` | 7 | SDR, PM, Management | chuck-automation:5 | 1 | 0 | — | Protect workflow dependency |
| QBO/OPS/Reports | `chuck_report_pilot_runs` | 3 | SDR, PM, Management | chuck-automation:4 | 0 | 0 | — | Review; not approved for deletion |
| QBO/OPS/Reports | `chuck_report_sod_meetings` | 16 | SDR, PM, Management | chuck-automation:4 | 2 | 2 | — | Review; not approved for deletion |
| QBO/OPS/Reports | `meeting_outcome_ledger` | 0 | SDR, PM, Management | chuck-automation:4 | 3 | 4 | meeting_outcome_ledger, qbo_records | Protect workflow dependency |
| QBO/OPS/Reports | `qbo_intake_events` | 122 | SDR, PM, Management | chuck-automation:40, chuck-data-engine:1 | 2 | 0 | qbo_intake_submissions | Protect workflow dependency |
| QBO/OPS/Reports | `qbo_intake_identity_correction_audit` | 0 | SDR, PM, Management | no literal references | 0 | 3 | qbo_intake_submissions | Protect workflow dependency |
| QBO/OPS/Reports | `qbo_intake_identity_links` | 16 | SDR, PM, Management | no literal references | 4 | 2 | user_registry, client_registry, qbo_intake_submissions | Protect workflow dependency |
| QBO/OPS/Reports | `qbo_intake_submissions` | 16 | SDR, PM, Management | chuck-automation:38, chuck-data-engine:4, lynx:2 | 3 | 4 | — | Protect workflow dependency |
| QBO/OPS/Reports | `qbo_rid_sequence` | 1 | SDR, PM, Management | chuck-automation:2 | 0 | 0 | — | Protect workflow dependency |
| QBO/OPS/Reports | `qbo_tracker_test` | 16 | SDR, PM, Management | chuck-automation:10 | 1 | 2 | — | Protect workflow dependency |
| SAGI | `sagi_backfill_state` | 33 | SDR, Management | chuck-data-engine:11 | 0 | 0 | — | Retain or reconcile |
| SAGI | `sagi_call_logs` | 251463 | SDR, Management | chuck-data-engine:7, lynx:2 | 0 | 0 | — | Retain or reconcile |
| SAGI | `sagi_hourly_aggregates` | 0 | SDR, Management | no literal references | 0 | 0 | — | Review; not approved for deletion |
| SAGI | `sagi_legacy_source_settings` | 56 | SDR, Management | no literal references | 2 | 3 | — | Retain or reconcile |
| SAGI | `sagi_sync_state` | 33 | SDR, Management | chuck-data-engine:5 | 0 | 0 | — | Retain or reconcile |
| SAGI | `sagi_workspace_mapping` | 33 | SDR, Management | no literal references | 1 | 0 | — | Retain or reconcile |

## SQL dependency details

### `account_team_mapping_atl_backup_20261111`

- Group / audience: AI/Backup / Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 0.
- Worker mentions: no literal references. Disposition: **Review; not approved for deletion**.

### `chuck_ai_usage_events`

- Group / audience: AI/Backup / Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-automation:3. Disposition: **Retain or reconcile**.

### `canonical_client_owner_source_refs`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_client_owner_ref_evidence`.
- Triggers defined on or referring to table: `trg_can3_owner_refs_delete`, `trg_can3_owner_refs_insert`, `trg_can3_owner_refs_update`.
- Outgoing foreign keys: `client_registry`; SQLite indexes: 2.
- Worker mentions: no literal references. Disposition: **Retain or reconcile**.

### `canonical_migration_exceptions`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_ops_cutover_health`, `v_canonical_stage1_exceptions`.
- Triggers defined on or referring to table: `trg_can2_client_insert`, `trg_can2_client_update`, `trg_can2_org_insert`, `trg_can2_org_update`, `trg_can2_sdr_insert`, `trg_can2_sdr_update`.
- Outgoing foreign keys: `user_registry`; SQLite indexes: 1.
- Worker mentions: no literal references. Disposition: **Retain or reconcile**.

### `canonical_sync_events`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: `trg_can2_client_delete`, `trg_can2_client_insert`, `trg_can2_client_update`, `trg_can2_org_delete`, `trg_can2_org_insert`, `trg_can2_org_update`, `trg_can2_sdr_delete`, `trg_can2_sdr_insert`, `trg_can2_sdr_update`.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: no literal references. Disposition: **Review; not approved for deletion**.

### `client_registry`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_account_team_current`, `v_canonical_client_owner_ref_evidence`, `v_canonical_coe_scope_current`, `v_canonical_stage1_coverage`, `v_canonical_stage2_data_quality`, `v_identity_account_key_evidence`, `v_identity_client_assignments_current`, `v_identity_clients_current`, `v_identity_qbo_client_current`, `v_identity_qbo_intake_current`, `v_identity_sagi_workspaces_current`.
- Triggers defined on or referring to table: `trg_can2_client_delete`, `trg_can2_client_insert`, `trg_can2_client_update`, `trg_can3_owner_refs_delete`, `trg_can3_owner_refs_insert`, `trg_can3_owner_refs_update`, `trg_client_registry_account_insert`, `trg_client_registry_account_rename`, `trg_client_registry_id_immutable`, `trg_client_registry_no_delete`.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-automation:5, chuck-data-engine:1. Disposition: **Retain or reconcile**.

### `client_team_assignments`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_account_team_current`, `v_canonical_client_owner_ref_evidence`, `v_canonical_coe_scope_current`, `v_canonical_daily_qbo_current`, `v_canonical_stage2_data_quality`.
- Triggers defined on or referring to table: `trg_can2_client_delete`, `trg_can2_client_insert`, `trg_can2_client_update`.
- Outgoing foreign keys: `user_registry`, `client_registry`; SQLite indexes: 2.
- Worker mentions: chuck-automation:3. Disposition: **Retain or reconcile**.

### `client_verified_aliases`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_identity_account_key_evidence`.
- Triggers defined on or referring to table: `trg_client_verified_alias_no_delete`, `trg_client_verified_alias_no_update`.
- Outgoing foreign keys: `client_registry`; SQLite indexes: 1.
- Worker mentions: no literal references. Disposition: **Review; not approved for deletion**.

### `user_registry`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_account_team_current`, `v_canonical_client_owner_ref_evidence`, `v_canonical_coe_scope_current`, `v_canonical_daily_qbo_current`, `v_canonical_org_people_current`, `v_canonical_qbo_evidence`, `v_canonical_sdr_reporting_current`, `v_canonical_stage1_coverage`, `v_canonical_stage2_data_quality`, `v_identity_client_assignments_current`, `v_identity_org_hierarchy_current`, `v_identity_qbo_historical_evidence`, `v_identity_qbo_intake_current`, `v_identity_sdr_hierarchy_current`, `v_identity_users_current`.
- Triggers defined on or referring to table: `trg_can2_client_insert`, `trg_can2_client_update`, `trg_can2_org_delete`, `trg_can2_org_insert`, `trg_can2_org_update`, `trg_can2_sdr_delete`, `trg_can2_sdr_insert`, `trg_can2_sdr_update`, `trg_user_registry_id_immutable`, `trg_user_registry_no_delete`, `trg_user_registry_org_insert`, `trg_user_registry_otp_insert`, `trg_user_registry_otp_verify`.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-automation:17, chuck-data-engine:2. Disposition: **Retain or reconcile**.

### `user_reporting_lines`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_org_people_current`, `v_canonical_sdr_reporting_current`, `v_canonical_stage1_coverage`, `v_canonical_stage2_data_quality`.
- Triggers defined on or referring to table: `trg_can2_org_delete`, `trg_can2_org_insert`, `trg_can2_org_update`, `trg_can2_sdr_delete`, `trg_can2_sdr_insert`, `trg_can2_sdr_update`.
- Outgoing foreign keys: `user_registry`; SQLite indexes: 2.
- Worker mentions: chuck-automation:3. Disposition: **Retain or reconcile**.

### `user_role_assignments`

- Group / audience: Canonical Identity / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_stage1_coverage`, `v_canonical_stage2_data_quality`.
- Triggers defined on or referring to table: `trg_can2_org_delete`, `trg_can2_org_insert`, `trg_can2_org_update`.
- Outgoing foreign keys: `user_registry`; SQLite indexes: 2.
- Worker mentions: chuck-automation:3. Disposition: **Retain or reconcile**.

### `_cf_KV`

- Group / audience: Internal / System.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 0.
- Worker mentions: no literal references. Disposition: **Never touch**.

### `sqlite_sequence`

- Group / audience: Internal / System.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 0.
- Worker mentions: no literal references. Disposition: **Never touch**.

### `admin_control_audit_log`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: `admin_control_audit_immutable_delete`, `admin_control_audit_immutable_update`.
- Outgoing foreign keys: none detected; SQLite indexes: 3.
- Worker mentions: lynx:14, chuck-domain-engine:6. Disposition: **Review; not approved for deletion**.

### `lynx_admin_full_grants`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: `trg_lynx_superadmin_owner_insert`, `trg_lynx_superadmin_owner_update`.
- Outgoing foreign keys: `lynx_otp_identities`; SQLite indexes: 2.
- Worker mentions: chuck-automation:8, chuck-data-engine:1, lynx:7. Disposition: **Retain or reconcile**.

### `lynx_admin_mapping_action_audit`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 3.
- Worker mentions: chuck-automation:7. Disposition: **Review; not approved for deletion**.

### `lynx_admin_mapping_write_guard`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-automation:1. Disposition: **Review; not approved for deletion**.

### `lynx_admin_role_versions`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: `org_people`; SQLite indexes: 3.
- Worker mentions: chuck-automation:7, lynx:5. Disposition: **Review; not approved for deletion**.

### `lynx_management_read_grants`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: `lynx_otp_identities`; SQLite indexes: 2.
- Worker mentions: lynx:2. Disposition: **Retain or reconcile**.

### `lynx_otp_access_grants`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: `trg_lynx_superadmin_owner_insert`, `trg_lynx_superadmin_owner_update`.
- Outgoing foreign keys: `lynx_otp_identities`; SQLite indexes: 2.
- Worker mentions: chuck-automation:7, chuck-data-engine:1, lynx:11. Disposition: **Retain or reconcile**.

### `lynx_otp_challenges`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: `lynx_otp_identities`; SQLite indexes: 3.
- Worker mentions: lynx:14. Disposition: **Retain or reconcile**.

### `lynx_otp_identities`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: `v_identity_users_current`.
- Triggers defined on or referring to table: `trg_lynx_superadmin_owner_insert`, `trg_lynx_superadmin_owner_update`, `trg_user_registry_otp_insert`, `trg_user_registry_otp_verify`.
- Outgoing foreign keys: none detected; SQLite indexes: 3.
- Worker mentions: chuck-automation:9, chuck-data-engine:1, lynx:21. Disposition: **Retain or reconcile**.

### `lynx_otp_sessions`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: `lynx_otp_identities`; SQLite indexes: 3.
- Worker mentions: chuck-automation:2, lynx:8. Disposition: **Retain or reconcile**.

### `lynx_qbo_record_grants`

- Group / audience: LYNX Auth/Admin / Authorized LYNX users, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: `lynx_otp_identities`; SQLite indexes: 2.
- Worker mentions: chuck-automation:2, lynx:4. Disposition: **Retain or reconcile**.

### `cleaner_removal_grid`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-data-engine:4. Disposition: **Original 14: protect**.

### `COE_MASTER`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: `v_identity_coe_legacy_client_labels`, `v_identity_coe_master_client_evidence`, `v_identity_stage3_reconciliation`.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 4.
- Worker mentions: chuck-automation:2, chuck-data-engine:12, chuck-domain-engine:17. Disposition: **Original 14: protect**.

### `COE_MASTER_DUPLICATE_BACKUP_20261004_V2`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 0.
- Worker mentions: no literal references. Disposition: **Original 14: protect**.

### `Contact_NA_DB`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 2.
- Worker mentions: chuck-data-engine:5. Disposition: **Original 14: protect**.

### `email_directory_grid`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: no literal references. Disposition: **Original 14: protect**.

### `Email_NA_DB`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-data-engine:5. Disposition: **Original 14: protect**.

### `hash_config`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-data-engine:1. Disposition: **Original 14: protect**.

### `QBO_NA_DB`

- Group / audience: Protected Cleaner / COE, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 4.
- Worker mentions: no literal references. Disposition: **Original 14: protect**.

### `account_team_mapping`

- Group / audience: Protected Org/QFR / SDR, COE, PM, Management.
- Direct referencing views: `qbo_tracker_test_enriched`, `v_canonical_account_team_current`, `v_canonical_ops_cutover_health`, `v_canonical_sagi_config_parity`, `v_canonical_stage1_coverage`, `v_canonical_stage2_data_quality`, `v_canonical_stage3_dependency_inventory`, `v_identity_client_assignments_current`, `v_identity_clients_current`.
- Triggers defined on or referring to table: `trg_can2_client_delete`, `trg_can2_client_insert`, `trg_can2_client_update`, `trg_can3_owner_refs_delete`, `trg_can3_owner_refs_insert`, `trg_can3_owner_refs_update`, `trg_can4_sagi_config_delete`, `trg_can4_sagi_config_insert`, `trg_can4_sagi_config_update`, `trg_client_registry_account_insert`, `trg_client_registry_account_rename`.
- Outgoing foreign keys: none detected; SQLite indexes: 6.
- Worker mentions: chuck-automation:23, chuck-data-engine:18, lynx:9, chuck-domain-engine:13. Disposition: **Original 14: protect**.

### `mapping_audit_log`

- Group / audience: Protected Org/QFR / SDR, COE, PM, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 2.
- Worker mentions: chuck-automation:10, chuck-data-engine:5, lynx:14. Disposition: **Original 14: protect**.

### `org_people`

- Group / audience: Protected Org/QFR / SDR, COE, PM, Management.
- Direct referencing views: `v_canonical_ops_cutover_health`, `v_canonical_org_people_current`, `v_canonical_stage1_coverage`, `v_canonical_stage2_data_quality`, `v_canonical_stage3_dependency_inventory`, `v_identity_client_assignments_current`, `v_identity_org_hierarchy_current`, `v_identity_qbo_historical_evidence`, `v_identity_sdr_hierarchy_current`, `v_identity_users_current`.
- Triggers defined on or referring to table: `trg_can2_org_delete`, `trg_can2_org_insert`, `trg_can2_org_update`, `trg_can2_sdr_insert`, `trg_can2_sdr_update`, `trg_lynx_superadmin_owner_insert`, `trg_lynx_superadmin_owner_update`, `trg_user_registry_org_insert`.
- Outgoing foreign keys: none detected; SQLite indexes: 4.
- Worker mentions: chuck-automation:57, chuck-data-engine:30, lynx:29, chuck-domain-engine:12. Disposition: **Original 14: protect**.

### `qbo_records`

- Group / audience: Protected Org/QFR / SDR, COE, PM, Management.
- Direct referencing views: `chuck_meeting_ops_current`, `v_canonical_daily_qbo_current`, `v_canonical_historical_account_review`, `v_canonical_qbo_evidence`, `v_canonical_qbo_unresolved_account_labels`, `v_identity_daily_qbo_current`, `v_identity_qbo_client_current`, `v_identity_qbo_historical_evidence`.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 9.
- Worker mentions: chuck-automation:51, chuck-data-engine:15, lynx:15. Disposition: **Original 14: protect**.

### `qfr_refresh_runs`

- Group / audience: Protected Org/QFR / SDR, COE, PM, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 2.
- Worker mentions: chuck-automation:12, chuck-data-engine:11. Disposition: **Original 14: protect**.

### `sdr_reporting_mapping`

- Group / audience: Protected Org/QFR / SDR, COE, PM, Management.
- Direct referencing views: `qbo_tracker_test_enriched`, `v_canonical_ops_cutover_health`, `v_canonical_stage1_coverage`, `v_canonical_stage3_dependency_inventory`, `v_identity_sdr_hierarchy_current`.
- Triggers defined on or referring to table: `trg_can2_sdr_delete`, `trg_can2_sdr_insert`, `trg_can2_sdr_update`, `trg_qbo_intake_test_mirror_insert`.
- Outgoing foreign keys: none detected; SQLite indexes: 3.
- Worker mentions: chuck-automation:15, chuck-data-engine:14, lynx:7, chuck-domain-engine:15. Disposition: **Original 14: protect**.

### `chuck_meeting_ops_events`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `chuck_meeting_ops_timeline`.
- Triggers defined on or referring to table: `trg_chuck_meeting_ops_events_no_delete`, `trg_chuck_meeting_ops_events_no_update`.
- Outgoing foreign keys: none detected; SQLite indexes: 6.
- Worker mentions: chuck-automation:2. Disposition: **Protect workflow dependency**.

### `chuck_meeting_ops_followups`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `chuck_sdr_followup_tracker`.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 6.
- Worker mentions: chuck-automation:16. Disposition: **Protect workflow dependency**.

### `chuck_meeting_ops_stage`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `chuck_meeting_ops_current`.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 3.
- Worker mentions: chuck-automation:5. Disposition: **Protect workflow dependency**.

### `chuck_report_pilot_runs`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 2.
- Worker mentions: chuck-automation:4. Disposition: **Review; not approved for deletion**.

### `chuck_report_sod_meetings`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `v_canonical_daily_sod_current`, `v_identity_daily_sod_current`.
- Triggers defined on or referring to table: `trg_chuck_report_sod_meetings_no_delete`, `trg_chuck_report_sod_meetings_no_update`.
- Outgoing foreign keys: none detected; SQLite indexes: 2.
- Worker mentions: chuck-automation:4. Disposition: **Review; not approved for deletion**.

### `meeting_outcome_ledger`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `chuck_meeting_ops_timeline`, `meeting_outcome_current`, `meeting_outcome_unified_history`.
- Triggers defined on or referring to table: `trg_meeting_outcome_correct_prior`, `trg_meeting_outcome_no_delete`, `trg_meeting_outcome_no_update`, `trg_meeting_outcome_one_root`.
- Outgoing foreign keys: `meeting_outcome_ledger`, `qbo_records`; SQLite indexes: 4.
- Worker mentions: chuck-automation:4. Disposition: **Protect workflow dependency**.

### `qbo_intake_events`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `chuck_meeting_ops_timeline`, `meeting_outcome_unified_history`.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: `qbo_intake_submissions`; SQLite indexes: 2.
- Worker mentions: chuck-automation:40, chuck-data-engine:1. Disposition: **Protect workflow dependency**.

### `qbo_intake_identity_correction_audit`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: `trg_qbo_intake_identity_audit_no_delete`, `trg_qbo_intake_identity_audit_no_update`, `trg_qbo_intake_identity_on_source_correction`.
- Outgoing foreign keys: `qbo_intake_submissions`; SQLite indexes: 0.
- Worker mentions: no literal references. Disposition: **Protect workflow dependency**.

### `qbo_intake_identity_links`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `v_canonical_qbo_evidence`, `v_identity_qbo_historical_evidence`, `v_identity_qbo_intake_persisted`, `v_identity_stage3_reconciliation`.
- Triggers defined on or referring to table: `trg_qbo_intake_identity_on_insert`, `trg_qbo_intake_identity_on_source_correction`.
- Outgoing foreign keys: `user_registry`, `client_registry`, `qbo_intake_submissions`; SQLite indexes: 3.
- Worker mentions: no literal references. Disposition: **Protect workflow dependency**.

### `qbo_intake_submissions`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `chuck_meeting_ops_timeline`, `qbo_tracker_test_enriched`, `v_identity_qbo_intake_current`.
- Triggers defined on or referring to table: `trg_qbo_intake_identity_on_insert`, `trg_qbo_intake_identity_on_source_correction`, `trg_qbo_intake_test_mirror_insert`, `trg_qbo_intake_test_mirror_status`.
- Outgoing foreign keys: none detected; SQLite indexes: 7.
- Worker mentions: chuck-automation:38, chuck-data-engine:4, lynx:2. Disposition: **Protect workflow dependency**.

### `qbo_rid_sequence`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: chuck-automation:2. Disposition: **Protect workflow dependency**.

### `qbo_tracker_test`

- Group / audience: QBO/OPS/Reports / SDR, PM, Management.
- Direct referencing views: `qbo_tracker_test_enriched`.
- Triggers defined on or referring to table: `trg_qbo_intake_test_mirror_insert`, `trg_qbo_intake_test_mirror_status`.
- Outgoing foreign keys: none detected; SQLite indexes: 9.
- Worker mentions: chuck-automation:10. Disposition: **Protect workflow dependency**.

### `sagi_backfill_state`

- Group / audience: SAGI / SDR, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 0.
- Worker mentions: chuck-data-engine:11. Disposition: **Retain or reconcile**.

### `sagi_call_logs`

- Group / audience: SAGI / SDR, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 3.
- Worker mentions: chuck-data-engine:7, lynx:2. Disposition: **Retain or reconcile**.

### `sagi_hourly_aggregates`

- Group / audience: SAGI / SDR, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: no literal references. Disposition: **Review; not approved for deletion**.

### `sagi_legacy_source_settings`

- Group / audience: SAGI / SDR, Management.
- Direct referencing views: `v_canonical_admin_account_display_only`, `v_canonical_sagi_config_parity`.
- Triggers defined on or referring to table: `trg_can4_sagi_config_delete`, `trg_can4_sagi_config_insert`, `trg_can4_sagi_config_update`.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: no literal references. Disposition: **Retain or reconcile**.

### `sagi_sync_state`

- Group / audience: SAGI / SDR, Management.
- Direct referencing views: none detected.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 0.
- Worker mentions: chuck-data-engine:5. Disposition: **Retain or reconcile**.

### `sagi_workspace_mapping`

- Group / audience: SAGI / SDR, Management.
- Direct referencing views: `v_identity_sagi_workspaces_current`.
- Triggers defined on or referring to table: none detected.
- Outgoing foreign keys: none detected; SQLite indexes: 1.
- Worker mentions: no literal references. Disposition: **Retain or reconcile**.

## Method and limitations

- Source: live Cloudflare D1 `sqlite_master`, `PRAGMA foreign_key_list`, row counts, and deployed Worker bundles.
- Worker counts are case-sensitive string occurrences, may include dormant branches and are **not** proof of a live consumer or a writer. Undetected dynamic SQL and external jobs are possible.
- Team audiences are architectural mapping, **not** verified grants. `org_people` teams are SDR, COE, and APM (PM role). Management is a cross-team authorization audience.
- SQL view counts are direct references only. Triggers can have additional transitive effects.
- Operational workflows protected: COE Cleaner, QBO submission, ATL approval, PM meeting outcomes, plus the original 14 tables.
- This is an inventory, **not a Stage 4 deletion list**. Candidate status demands further code-path validation, testing, archive and rollback checks.