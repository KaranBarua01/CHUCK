-- Stage 1 of the strict TWO-QBO-TABLE target (qbo_records + qbo_activity).
-- Additive only. Existing operational tables remain live until a separately
-- verified Worker cutover replaces job claims, retry delivery and event writes.
-- All new JSON columns are preservation fields, not a new business workflow.
-- This migration is intentionally one-shot: do NOT reapply ALTER statements.
-- Execution must happen in the D1 batch transaction after QA.
--
-- qbo_records continues to own all Meeting/NDA/RFQ business details.
-- qbo_activity continues to own existing Stage 1 -> SDR 1..5 -> PM columns.
ALTER TABLE qbo_records ADD COLUMN workflow_submission_id TEXT;
ALTER TABLE qbo_records ADD COLUMN workflow_submission_key TEXT;
ALTER TABLE qbo_records ADD COLUMN workflow_source_channel_id TEXT;
ALTER TABLE qbo_records ADD COLUMN workflow_slack_team_id TEXT;
ALTER TABLE qbo_records ADD COLUMN workflow_sdr_member_id TEXT;
ALTER TABLE qbo_records ADD COLUMN workflow_atl_member_id TEXT;
ALTER TABLE qbo_records ADD COLUMN workflow_tl_member_id TEXT;
ALTER TABLE qbo_records ADD COLUMN workflow_nonmeeting_events_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(workflow_nonmeeting_events_json));
ALTER TABLE qbo_activity ADD COLUMN journey_events_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(journey_events_json));
ALTER TABLE qbo_activity ADD COLUMN scheduled_actions_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(scheduled_actions_json));
ALTER TABLE qbo_activity ADD COLUMN next_scheduled_action_due_at_utc TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_qbo_master_submission_key
 ON qbo_records(workflow_submission_key) WHERE workflow_submission_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_qbo_journey_next_scheduled
 ON qbo_activity(next_scheduled_action_due_at_utc,approval_status);

-- Preserve verified source identities only for CHUCK_SLACK-owned masters.
UPDATE qbo_records SET
 workflow_submission_id=(SELECT i.submission_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_submission_key=(SELECT i.submission_key FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_source_channel_id=(SELECT i.source_channel_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_slack_team_id=(SELECT i.slack_team_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_sdr_member_id=(SELECT i.sdr_member_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_atl_member_id=(SELECT i.atl_member_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_tl_member_id=(SELECT i.tl_member_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1)
WHERE refresh_run_id='CHUCK_SLACK'
 AND EXISTS(SELECT 1 FROM qbo_intake_submissions i WHERE i.response_id=qbo_records.id);

-- NDA/RFQ do not have a Meeting Journey, so preserve their eligible
-- approval/delivery/identity events only on their qbo_records master.
UPDATE qbo_records SET workflow_nonmeeting_events_json=COALESCE((
 SELECT json_group_array(json(payload))
 FROM (SELECT json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
  FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
  WHERE i.response_id=qbo_records.id ORDER BY e.happened_at,e.event_id)
),'[]')
WHERE qbo IN ('NDA','RFQ')
 AND EXISTS(SELECT 1 FROM qbo_intake_submissions i JOIN qbo_intake_events e
            ON e.submission_id=i.submission_id WHERE i.response_id=qbo_records.id);

-- One complete chronology per Meeting: original intake audit, operational
-- planning/update evidence, and every raw QFR PM outcome/correction row.
-- Current stage/5 SDR/3 reschedule/PM snapshot columns remain UNCHANGED.
UPDATE qbo_activity SET
 journey_events_json=COALESCE((
 SELECT json_group_array(json(payload))
 FROM (SELECT payload FROM (SELECT e.happened_at AS at,'intake:'||e.event_id AS unique_key,json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id WHERE i.response_id=qbo_activity.response_id
 UNION ALL 
SELECT o.happened_at_utc AS at,'ops:'||o.event_id AS unique_key,json_object('origin','chuck_meeting_ops_events','data',json_object('event_id',o.event_id,'meeting_id',o.meeting_id,'source_system',o.source_system,'event_type',o.event_type,'event_status',o.event_status,'actor_member_id',o.actor_member_id,'source_name',o.source_name,'source_event_id',o.source_event_id,'related_task_id',o.related_task_id,'old_value_json',o.old_value_json,'new_value_json',o.new_value_json,'previous_meeting_date_ct',o.previous_meeting_date_ct,'new_meeting_date_ct',o.new_meeting_date_ct,'happened_at_utc',o.happened_at_utc,'idempotency_key',o.idempotency_key,'notes',o.notes)) AS payload
 FROM chuck_meeting_ops_events o WHERE o.meeting_id=qbo_activity.response_id
 UNION ALL 
SELECT p.recorded_at_utc AS at,'pm:'||p.event_id AS unique_key,json_object('origin','meeting_outcome_ledger','data',json_object('event_id',p.event_id,'response_id',p.response_id,'source_system',p.source_system,'attempt_key',p.attempt_key,'source_event_id',p.source_event_id,'event_kind',p.event_kind,'prospect_showed',p.prospect_showed,'client_showed',p.client_showed,'verdict',p.verdict,'ops_rating',p.ops_rating,'notes',p.notes,'recorded_by_member_id',p.recorded_by_member_id,'recorded_at_utc',p.recorded_at_utc,'previous_event_id',p.previous_event_id,'meeting_date_snapshot',p.meeting_date_snapshot,'meeting_time_snapshot',p.meeting_time_snapshot,'time_zone_snapshot',p.time_zone_snapshot,'evidence_ref',p.evidence_ref)) AS payload
 FROM meeting_outcome_ledger p WHERE p.response_id=qbo_activity.response_id) ORDER BY at,unique_key)
 ),'[]')
WHERE qbo_type='Meeting'
 AND (EXISTS(SELECT 1 FROM qbo_intake_events e JOIN qbo_intake_submissions i
  ON i.submission_id=e.submission_id WHERE i.response_id=qbo_activity.response_id)
  OR EXISTS(SELECT 1 FROM chuck_meeting_ops_events o WHERE o.meeting_id=qbo_activity.response_id)
  OR EXISTS(SELECT 1 FROM meeting_outcome_ledger p WHERE p.response_id=qbo_activity.response_id));

-- Task queue projection preserves every existing original task: scheduled
-- callbacks, D2/D1/H2/H1 reminders, due times, statuses, attempt claims
-- and Slack receipts. Not a completed SDR follow-up unless task completed.
UPDATE qbo_activity SET
 scheduled_actions_json=COALESCE((
 SELECT json_group_array(json(payload))
 FROM (SELECT json_object('origin','chuck_meeting_ops_followups','data',json_object('task_id',f.task_id,'meeting_id',f.meeting_id,'contact_target',f.contact_target,'contact_method',f.contact_method,'assigned_member_id',f.assigned_member_id,'due_at_utc',f.due_at_utc,'task_status',f.task_status,'call_result',f.call_result,'completed_at_utc',f.completed_at_utc,'completed_by_member_id',f.completed_by_member_id,'notes',f.notes,'created_at_utc',f.created_at_utc,'updated_at_utc',f.updated_at_utc,'followup_stage',f.followup_stage,'schedule_key',f.schedule_key,'reminder_status',f.reminder_status,'reminder_attempts',f.reminder_attempts,'reminder_claimed_at_utc',f.reminder_claimed_at_utc,'reminder_sent_at_utc',f.reminder_sent_at_utc,'team_message_status',f.team_message_status,'team_message_attempts',f.team_message_attempts,'team_message_ts',f.team_message_ts)) AS payload
  FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
  ORDER BY f.due_at_utc,f.task_id)
 ),'[]'),
 next_scheduled_action_due_at_utc=(
  SELECT MIN(f.due_at_utc) FROM chuck_meeting_ops_followups f
  WHERE f.meeting_id=qbo_activity.response_id AND f.task_status='PLANNED'
   AND f.reminder_status IN ('NONE','QUEUED','FAILED','CLAIMED'))
WHERE qbo_type='Meeting' AND EXISTS(
 SELECT 1 FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id);
