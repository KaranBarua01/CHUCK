-- Strict two-table retired legacy -> canonical event/status mirrors.
-- Must verify no old table writes after strict production activation, and all
-- 194 OPS events, 196 followups, 32 OPS stage rows, 21 QFR PM outcome events
-- exist in qbo_activity. Never touch canonical source-owned triggers or audit guards.
DROP TRIGGER IF EXISTS trg_qbo_activity_approval_sdr_followup;
DROP TRIGGER IF EXISTS trg_qbo_activity_chuck_pm_outcome_insert;
DROP TRIGGER IF EXISTS trg_qbo_activity_decision_insert;
DROP TRIGGER IF EXISTS trg_qbo_activity_rescheduled_insert;
DROP TRIGGER IF EXISTS trg_qbo_activity_intake_status;
DROP TRIGGER IF EXISTS trg_qbo_activity_followup_complete;
DROP TRIGGER IF EXISTS trg_qbo_activity_followup_insert;
DROP TRIGGER IF EXISTS trg_qbo_activity_next_sdr_task_insert;
DROP TRIGGER IF EXISTS trg_qbo_activity_next_sdr_task_status;
DROP TRIGGER IF EXISTS trg_qbo_activity_qfr_pm_outcome_insert;
DROP TRIGGER IF EXISTS trg_qbo_intake_test_mirror_insert;
DROP TRIGGER IF EXISTS trg_qbo_intake_test_mirror_status;
