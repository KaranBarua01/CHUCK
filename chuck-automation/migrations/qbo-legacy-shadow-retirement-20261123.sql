-- QBO two-table production cutover, legacy mirror retirement (2026-11-23).
-- Run only after CHUCK_QBO_STRICT_TWO_TABLES_ENABLED=true and verified R2 archival.
-- These triggers are legacy -> canonical mirror shims; they are not historical evidence.
-- Do NOT remove qbo_activity_master_insert or append-only audit guards.
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_followup_insert;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_followup_update;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_intake_insert;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_intake_update;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_insert;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_stage_insert;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_stage_update;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_pm_insert;
