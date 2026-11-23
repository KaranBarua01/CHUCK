-- Adds explicit ATL/TL-selected next SDR follow-up to the existing QBO journey.
-- Run ONCE after qbo-activity-journey-20261123.sql. No QBO source/history overwrite.
ALTER TABLE qbo_activity ADD COLUMN stage1_sdr_next_followup_due_at_utc TEXT;
ALTER TABLE qbo_activity ADD COLUMN stage1_sdr_next_followup_owner_member_id TEXT;
ALTER TABLE qbo_activity ADD COLUMN stage1_sdr_next_followup_approval_event_id TEXT;
CREATE INDEX IF NOT EXISTS idx_qbo_activity_sdr_followup_due
 ON qbo_activity(stage1_sdr_next_followup_due_at_utc);
-- Only an approved Meeting decision with an EXPLICIT follow-up deadline may populate fields.
-- No estimates for legacy/QFR meetings; their blank due dates are intentional.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_approval_sdr_followup
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type='APPROVED' AND json_valid(NEW.details_json)
 AND json_type(NEW.details_json,'$.sdr_followup_due_at_utc')='text'
BEGIN
 UPDATE qbo_activity SET
  stage1_sdr_next_followup_due_at_utc=json_extract(NEW.details_json,'$.sdr_followup_due_at_utc'),
  stage1_sdr_next_followup_owner_member_id=(
   SELECT i.sdr_member_id FROM qbo_intake_submissions i WHERE i.submission_id=NEW.submission_id),
  stage1_sdr_next_followup_approval_event_id=NEW.event_id,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT i.response_id FROM qbo_intake_submissions i
                    WHERE i.submission_id=NEW.submission_id AND i.qbo_type='Meeting');
END;

-- Explicitly readable PM scope for THIS rollout (Nov 23 onward). Read-only.
-- The live /ops-meeting-update picker continues to use its independently role-gated
-- production meeting catalog. This view neither assigns PM nor bypasses auth.
CREATE VIEW IF NOT EXISTS v_qbo_activity_pm_meetings_from_20261123 AS
SELECT a.response_id,a.approval_status,q.actual_date AS meeting_date,
 q.meeting_datetime_ct,q.meeting_time,q.time_zone,
 q.canonical_status,q.account,q.prospect_name,
 a.pm_prospect_showed,a.pm_client_showed,a.pm_rating,a.pm_notes,
 a.pm_update_date_utc,a.pm_outcome_history,
 a.stage1_sdr_next_followup_due_at_utc,
 a.stage1_sdr_next_followup_owner_member_id
FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id
WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED'
 AND q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1
 AND q.actual_date>='2026-11-23';
