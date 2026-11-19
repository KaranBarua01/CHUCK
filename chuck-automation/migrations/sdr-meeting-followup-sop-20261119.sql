-- SDR follow-up SOP; additive only, never alter QBO/QFR source rows.
-- Five dashboard slots are a presentation of normalized per-call rows.
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN followup_stage TEXT NOT NULL DEFAULT 'MANUAL';
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN schedule_key TEXT NOT NULL DEFAULT '';
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN reminder_status TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN reminder_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN reminder_claimed_at_utc TEXT;
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN reminder_sent_at_utc TEXT;
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN team_message_status TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN team_message_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chuck_meeting_ops_followups ADD COLUMN team_message_ts TEXT;
CREATE INDEX IF NOT EXISTS idx_sdr_followups_schedule ON chuck_meeting_ops_followups(meeting_id,schedule_key,task_status,call_result);
CREATE INDEX IF NOT EXISTS idx_sdr_followups_due ON chuck_meeting_ops_followups(task_status,reminder_status,due_at_utc);
CREATE VIEW IF NOT EXISTS chuck_sdr_followup_tracker AS
WITH ordered AS (
 SELECT meeting_id, followup_stage, due_at_utc, call_result, notes,
        completed_at_utc, completed_by_member_id, task_status,
        ROW_NUMBER() OVER (PARTITION BY meeting_id ORDER BY due_at_utc,created_at_utc,task_id) AS rn
 FROM chuck_meeting_ops_followups
 WHERE task_status NOT IN ('SKIPPED','CANCELLED')
)
SELECT meeting_id,
 MAX(CASE WHEN rn=1 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_1,
 MAX(CASE WHEN rn=2 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_2,
 MAX(CASE WHEN rn=3 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_3,
 MAX(CASE WHEN rn=4 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_4,
 MAX(CASE WHEN rn=5 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_5
FROM ordered WHERE rn<=5 GROUP BY meeting_id;
