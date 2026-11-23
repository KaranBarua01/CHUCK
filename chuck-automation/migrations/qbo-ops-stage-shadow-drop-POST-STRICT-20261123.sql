-- Post-strict rollback for legacy stage shadow bridge.
-- Execute only during accepted cutover after old OPS writes have stopped.
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_stage_insert;
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_stage_update;
