-- ADDITIVE migration for QBO Journey operational tasks.
-- PM selectors join approved Meeting qbo_activity rows; no old ledger is dropped.
ALTER TABLE qbo_activity ADD COLUMN next_sdr_followup_task_id TEXT;
ALTER TABLE qbo_activity ADD COLUMN next_sdr_followup_due_at_utc TEXT;
ALTER TABLE qbo_activity ADD COLUMN next_sdr_followup_status TEXT;
ALTER TABLE qbo_activity ADD COLUMN next_sdr_followup_owner_member_id TEXT;
CREATE INDEX IF NOT EXISTS idx_qbo_activity_next_sdr_due
 ON qbo_activity(next_sdr_followup_status,next_sdr_followup_due_at_utc);

-- Existing trigger handles PLANNED -> COMPLETED transitions. The live SDR form
-- writes INSERT ... task_status='COMPLETED', which previously did NOT populate
-- the five visible journey slots. Use the same source fields on INSERT.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_followup_insert
AFTER INSERT ON chuck_meeting_ops_followups
WHEN NEW.task_status='COMPLETED' AND NEW.completed_at_utc IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  sdr_followup_1=CASE WHEN sdr_followup_count=0 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_1 END,
  sdr_followup_2=CASE WHEN sdr_followup_count=1 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_2 END,
  sdr_followup_3=CASE WHEN sdr_followup_count=2 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_3 END,
  sdr_followup_4=CASE WHEN sdr_followup_count=3 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_4 END,
  sdr_followup_5=CASE WHEN sdr_followup_count=4 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_5 END,
  sdr_followup_count=sdr_followup_count+1,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.meeting_id AND sdr_followup_count<5;
END;

-- Callback or ATL-approved follow-up is one explicit next action, not a completed attempt.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_next_sdr_task_insert
AFTER INSERT ON chuck_meeting_ops_followups
WHEN NEW.followup_stage IN ('CALLBACK','ATL_APPROVAL') AND NEW.task_status='PLANNED'
BEGIN
 UPDATE qbo_activity SET
   next_sdr_followup_task_id=NEW.task_id,
   next_sdr_followup_due_at_utc=NEW.due_at_utc,
   next_sdr_followup_status='PENDING',
   next_sdr_followup_owner_member_id=NEW.assigned_member_id,
   updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
   version=version+1
 WHERE response_id=NEW.meeting_id AND qbo_type='Meeting' AND approval_status='APPROVED'
  AND (next_sdr_followup_task_id IS NULL OR
       COALESCE(next_sdr_followup_status,'')<>'PENDING' OR
       NEW.followup_stage='CALLBACK' OR
       NEW.due_at_utc<=next_sdr_followup_due_at_utc);
END;
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_next_sdr_task_status
AFTER UPDATE OF task_status ON chuck_meeting_ops_followups
WHEN NEW.followup_stage IN ('CALLBACK','ATL_APPROVAL')
 AND OLD.task_status IS NOT NEW.task_status
BEGIN
 UPDATE qbo_activity SET
   next_sdr_followup_status=NEW.task_status,
   updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
   version=version+1
 WHERE response_id=NEW.meeting_id AND next_sdr_followup_task_id=NEW.task_id;
END;

-- Read-only task tracker. A reminder Pending is not a completed SDR follow-up.
CREATE VIEW IF NOT EXISTS v_qbo_activity_sdr_pending AS
SELECT a.response_id,q.actual_date AS meeting_date_ct,
 f.task_id,f.followup_stage,f.due_at_utc,f.assigned_member_id,
 f.task_status,f.reminder_status,f.schedule_key
FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id
JOIN chuck_meeting_ops_followups f ON f.meeting_id=a.response_id
WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED'
  AND q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1
  AND f.task_status='PLANNED';
