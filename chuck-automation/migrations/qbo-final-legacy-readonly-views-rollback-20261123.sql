-- Remove read-only compatibility aliases before recreating legacy tables
-- using qbo-final-legacy-tables-restore-20261123.sql. No audit data erased.
DROP VIEW IF EXISTS "qbo_intake_submissions";
DROP VIEW IF EXISTS "qbo_intake_events";
DROP VIEW IF EXISTS "qbo_tracker_test";
DROP VIEW IF EXISTS "chuck_meeting_ops_stage";
DROP VIEW IF EXISTS "chuck_meeting_ops_events";
DROP VIEW IF EXISTS "chuck_meeting_ops_followups";
DROP VIEW IF EXISTS "meeting_outcome_ledger";
DROP VIEW IF EXISTS "qbo_rid_sequence";
