-- FINAL PHYSICAL QBO LEGACY RETIREMENT (PRODUCTION - GUARDED).
-- PRECONDITIONS: both live Workers compiled with no legacy table SQL;
-- CHUCK strict mode true; 8-table exact private R2 archive; 654 immutable
-- audit snapshot rows, full per-column parity; D1 bookmark/foreign-key check;
-- latest end-to-end QBO acceptance and live Slack notification verification.
-- Only QBO business state remains in qbo_records + qbo_activity.
-- Shared identity, security, historical audit, and QFR tables remain.
-- FK: drop child intake events before parent submissions.
DROP TABLE IF EXISTS "qbo_intake_events";
DROP TABLE IF EXISTS "qbo_intake_submissions";
DROP TABLE IF EXISTS "qbo_tracker_test";
DROP TABLE IF EXISTS "chuck_meeting_ops_followups";
DROP TABLE IF EXISTS "chuck_meeting_ops_events";
DROP TABLE IF EXISTS "chuck_meeting_ops_stage";
DROP TABLE IF EXISTS "meeting_outcome_ledger";
DROP TABLE IF EXISTS "qbo_rid_sequence";
