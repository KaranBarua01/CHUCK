-- POST-CUTOVER ONLY: replace legacy QBO read-model view names.
-- DO NOT APPLY while CHUCK_QBO_STRICT_TWO_TABLES_ENABLED is unset/false.
-- Precondition: archived legacy view SQL/rows, verified backup bookmark,
-- prod read parity, fully accepted strict runtime and rollback path.
-- Old live views must remain until those conditions pass.
-- These six replacements preserve their historical public column contracts.
-- Any database write privilege or QBO scoring unlock is OUT OF SCOPE.

DROP VIEW IF EXISTS v_qbo_activity_sdr_pending;
CREATE VIEW v_qbo_activity_sdr_pending AS
 SELECT * FROM v_qbo_activity_sdr_pending_canonical_v2;

DROP VIEW IF EXISTS chuck_sdr_followup_tracker;
CREATE VIEW chuck_sdr_followup_tracker AS
 SELECT * FROM chuck_sdr_followup_tracker_canonical_v2;

DROP VIEW IF EXISTS chuck_meeting_ops_current;
CREATE VIEW chuck_meeting_ops_current AS
 SELECT * FROM chuck_meeting_ops_current_canonical_v2;

DROP VIEW IF EXISTS chuck_meeting_ops_timeline;
CREATE VIEW chuck_meeting_ops_timeline AS
 SELECT * FROM chuck_meeting_ops_timeline_canonical_v2;

DROP VIEW IF EXISTS meeting_outcome_unified_history;
CREATE VIEW meeting_outcome_unified_history AS
 SELECT * FROM meeting_outcome_unified_history_canonical_v2;

-- Existing meeting_outcome_current is QFR-only; retain source isolation.
DROP VIEW IF EXISTS meeting_outcome_current;
CREATE VIEW meeting_outcome_current AS
 SELECT * FROM meeting_outcome_current_canonical_v2 WHERE source_system='QFR';
