-- Exact production trigger SQL before mirror retirement; rollback only if explicitly
-- reverting the ingestion boundary. Restoring these while strict is ON is unnecessary.
DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_followup_insert;
CREATE TRIGGER trg_qbo_twotable_shadow_followup_insert
AFTER INSERT ON chuck_meeting_ops_followups
BEGIN
 UPDATE qbo_activity SET scheduled_actions_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT json_object('origin','chuck_meeting_ops_followups','data',json_object('task_id',f.task_id,'meeting_id',f.meeting_id,'contact_target',f.contact_target,'contact_method',f.contact_method,'assigned_member_id',f.assigned_member_id,'due_at_utc',f.due_at_utc,'task_status',f.task_status,'call_result',f.call_result,'completed_at_utc',f.completed_at_utc,'completed_by_member_id',f.completed_by_member_id,'notes',f.notes,'created_at_utc',f.created_at_utc,'updated_at_utc',f.updated_at_utc,'followup_stage',f.followup_stage,'schedule_key',f.schedule_key,'reminder_status',f.reminder_status,'reminder_attempts',f.reminder_attempts,'reminder_claimed_at_utc',f.reminder_claimed_at_utc,'reminder_sent_at_utc',f.reminder_sent_at_utc,'team_message_status',f.team_message_status,'team_message_attempts',f.team_message_attempts,'team_message_ts',f.team_message_ts)) AS payload
 FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
 ORDER BY f.due_at_utc,f.task_id)),'[]'),
 next_scheduled_action_due_at_utc=(SELECT MIN(f.due_at_utc) FROM chuck_meeting_ops_followups f
 WHERE f.meeting_id=qbo_activity.response_id AND f.task_status='PLANNED'
 AND f.reminder_status IN ('NONE','QUEUED','FAILED','CLAIMED')) WHERE response_id=NEW.meeting_id AND qbo_type='Meeting';
END;

DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_followup_update;
CREATE TRIGGER trg_qbo_twotable_shadow_followup_update
AFTER UPDATE OF task_status,call_result,completed_at_utc,completed_by_member_id,notes,due_at_utc,updated_at_utc,reminder_status,reminder_attempts,reminder_claimed_at_utc,reminder_sent_at_utc,team_message_status,team_message_attempts,team_message_ts ON chuck_meeting_ops_followups
BEGIN
 UPDATE qbo_activity SET scheduled_actions_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT json_object('origin','chuck_meeting_ops_followups','data',json_object('task_id',f.task_id,'meeting_id',f.meeting_id,'contact_target',f.contact_target,'contact_method',f.contact_method,'assigned_member_id',f.assigned_member_id,'due_at_utc',f.due_at_utc,'task_status',f.task_status,'call_result',f.call_result,'completed_at_utc',f.completed_at_utc,'completed_by_member_id',f.completed_by_member_id,'notes',f.notes,'created_at_utc',f.created_at_utc,'updated_at_utc',f.updated_at_utc,'followup_stage',f.followup_stage,'schedule_key',f.schedule_key,'reminder_status',f.reminder_status,'reminder_attempts',f.reminder_attempts,'reminder_claimed_at_utc',f.reminder_claimed_at_utc,'reminder_sent_at_utc',f.reminder_sent_at_utc,'team_message_status',f.team_message_status,'team_message_attempts',f.team_message_attempts,'team_message_ts',f.team_message_ts)) AS payload
 FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
 ORDER BY f.due_at_utc,f.task_id)),'[]'),
 next_scheduled_action_due_at_utc=(SELECT MIN(f.due_at_utc) FROM chuck_meeting_ops_followups f
 WHERE f.meeting_id=qbo_activity.response_id AND f.task_status='PLANNED'
 AND f.reminder_status IN ('NONE','QUEUED','FAILED','CLAIMED')) WHERE response_id=NEW.meeting_id AND qbo_type='Meeting';
END;

DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_intake_insert;
CREATE TRIGGER trg_qbo_twotable_shadow_intake_insert
AFTER INSERT ON qbo_intake_events
BEGIN
 UPDATE qbo_activity SET journey_events_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT payload FROM (SELECT e.happened_at AS at,'intake:'||e.event_id AS event_key,
 json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_activity.response_id
 UNION ALL SELECT o.happened_at_utc AS at,'ops:'||o.event_id AS event_key,
 json_object('origin','chuck_meeting_ops_events','data',json_object('event_id',o.event_id,'meeting_id',o.meeting_id,'source_system',o.source_system,'event_type',o.event_type,'event_status',o.event_status,'actor_member_id',o.actor_member_id,'source_name',o.source_name,'source_event_id',o.source_event_id,'related_task_id',o.related_task_id,'old_value_json',o.old_value_json,'new_value_json',o.new_value_json,'previous_meeting_date_ct',o.previous_meeting_date_ct,'new_meeting_date_ct',o.new_meeting_date_ct,'happened_at_utc',o.happened_at_utc,'idempotency_key',o.idempotency_key,'notes',o.notes)) AS payload
 FROM chuck_meeting_ops_events o WHERE o.meeting_id=qbo_activity.response_id
 UNION ALL SELECT p.recorded_at_utc AS at,'pm:'||p.event_id AS event_key,
 json_object('origin','meeting_outcome_ledger','data',json_object('event_id',p.event_id,'response_id',p.response_id,'source_system',p.source_system,'attempt_key',p.attempt_key,'source_event_id',p.source_event_id,'event_kind',p.event_kind,'prospect_showed',p.prospect_showed,'client_showed',p.client_showed,'verdict',p.verdict,'ops_rating',p.ops_rating,'notes',p.notes,'recorded_by_member_id',p.recorded_by_member_id,'recorded_at_utc',p.recorded_at_utc,'previous_event_id',p.previous_event_id,'meeting_date_snapshot',p.meeting_date_snapshot,'meeting_time_snapshot',p.meeting_time_snapshot,'time_zone_snapshot',p.time_zone_snapshot,'evidence_ref',p.evidence_ref)) AS payload
 FROM meeting_outcome_ledger p WHERE p.response_id=qbo_activity.response_id) ORDER BY at,event_key)),'[]') WHERE response_id=(SELECT i.response_id FROM qbo_intake_submissions i WHERE i.submission_id=NEW.submission_id) AND qbo_type='Meeting';
UPDATE qbo_records SET workflow_nonmeeting_events_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_records.id ORDER BY e.happened_at,e.event_id)),'[]')
 WHERE id=(SELECT i.response_id FROM qbo_intake_submissions i WHERE i.submission_id=NEW.submission_id) AND qbo IN ('NDA','RFQ');
END;

DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_intake_update;
CREATE TRIGGER trg_qbo_twotable_shadow_intake_update
AFTER UPDATE OF details_json,happened_at,event_type ON qbo_intake_events
BEGIN
 UPDATE qbo_activity SET journey_events_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT payload FROM (SELECT e.happened_at AS at,'intake:'||e.event_id AS event_key,
 json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_activity.response_id
 UNION ALL SELECT o.happened_at_utc AS at,'ops:'||o.event_id AS event_key,
 json_object('origin','chuck_meeting_ops_events','data',json_object('event_id',o.event_id,'meeting_id',o.meeting_id,'source_system',o.source_system,'event_type',o.event_type,'event_status',o.event_status,'actor_member_id',o.actor_member_id,'source_name',o.source_name,'source_event_id',o.source_event_id,'related_task_id',o.related_task_id,'old_value_json',o.old_value_json,'new_value_json',o.new_value_json,'previous_meeting_date_ct',o.previous_meeting_date_ct,'new_meeting_date_ct',o.new_meeting_date_ct,'happened_at_utc',o.happened_at_utc,'idempotency_key',o.idempotency_key,'notes',o.notes)) AS payload
 FROM chuck_meeting_ops_events o WHERE o.meeting_id=qbo_activity.response_id
 UNION ALL SELECT p.recorded_at_utc AS at,'pm:'||p.event_id AS event_key,
 json_object('origin','meeting_outcome_ledger','data',json_object('event_id',p.event_id,'response_id',p.response_id,'source_system',p.source_system,'attempt_key',p.attempt_key,'source_event_id',p.source_event_id,'event_kind',p.event_kind,'prospect_showed',p.prospect_showed,'client_showed',p.client_showed,'verdict',p.verdict,'ops_rating',p.ops_rating,'notes',p.notes,'recorded_by_member_id',p.recorded_by_member_id,'recorded_at_utc',p.recorded_at_utc,'previous_event_id',p.previous_event_id,'meeting_date_snapshot',p.meeting_date_snapshot,'meeting_time_snapshot',p.meeting_time_snapshot,'time_zone_snapshot',p.time_zone_snapshot,'evidence_ref',p.evidence_ref)) AS payload
 FROM meeting_outcome_ledger p WHERE p.response_id=qbo_activity.response_id) ORDER BY at,event_key)),'[]') WHERE response_id=(SELECT i.response_id FROM qbo_intake_submissions i WHERE i.submission_id=NEW.submission_id) AND qbo_type='Meeting';
UPDATE qbo_records SET workflow_nonmeeting_events_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_records.id ORDER BY e.happened_at,e.event_id)),'[]')
 WHERE id=(SELECT i.response_id FROM qbo_intake_submissions i WHERE i.submission_id=NEW.submission_id) AND qbo IN ('NDA','RFQ');
END;

DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_insert;
CREATE TRIGGER trg_qbo_twotable_shadow_ops_insert
AFTER INSERT ON chuck_meeting_ops_events
BEGIN
 UPDATE qbo_activity SET journey_events_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT payload FROM (SELECT e.happened_at AS at,'intake:'||e.event_id AS event_key,
 json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_activity.response_id
 UNION ALL SELECT o.happened_at_utc AS at,'ops:'||o.event_id AS event_key,
 json_object('origin','chuck_meeting_ops_events','data',json_object('event_id',o.event_id,'meeting_id',o.meeting_id,'source_system',o.source_system,'event_type',o.event_type,'event_status',o.event_status,'actor_member_id',o.actor_member_id,'source_name',o.source_name,'source_event_id',o.source_event_id,'related_task_id',o.related_task_id,'old_value_json',o.old_value_json,'new_value_json',o.new_value_json,'previous_meeting_date_ct',o.previous_meeting_date_ct,'new_meeting_date_ct',o.new_meeting_date_ct,'happened_at_utc',o.happened_at_utc,'idempotency_key',o.idempotency_key,'notes',o.notes)) AS payload
 FROM chuck_meeting_ops_events o WHERE o.meeting_id=qbo_activity.response_id
 UNION ALL SELECT p.recorded_at_utc AS at,'pm:'||p.event_id AS event_key,
 json_object('origin','meeting_outcome_ledger','data',json_object('event_id',p.event_id,'response_id',p.response_id,'source_system',p.source_system,'attempt_key',p.attempt_key,'source_event_id',p.source_event_id,'event_kind',p.event_kind,'prospect_showed',p.prospect_showed,'client_showed',p.client_showed,'verdict',p.verdict,'ops_rating',p.ops_rating,'notes',p.notes,'recorded_by_member_id',p.recorded_by_member_id,'recorded_at_utc',p.recorded_at_utc,'previous_event_id',p.previous_event_id,'meeting_date_snapshot',p.meeting_date_snapshot,'meeting_time_snapshot',p.meeting_time_snapshot,'time_zone_snapshot',p.time_zone_snapshot,'evidence_ref',p.evidence_ref)) AS payload
 FROM meeting_outcome_ledger p WHERE p.response_id=qbo_activity.response_id) ORDER BY at,event_key)),'[]') WHERE response_id=NEW.meeting_id AND qbo_type='Meeting';
END;

DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_stage_insert;
CREATE TRIGGER trg_qbo_twotable_shadow_ops_stage_insert
AFTER INSERT ON chuck_meeting_ops_stage
BEGIN
 UPDATE qbo_activity SET ops_stage_json=json_object(
    'meeting_id',NEW.meeting_id,
    'source_system',NEW.source_system,
    'ops_owner_member_id',NEW.ops_owner_member_id,
    'workflow_status',NEW.workflow_status,
    'confirmation_status',NEW.confirmation_status,
    'outcome_review_status',NEW.outcome_review_status,
    'proposed_outcome',NEW.proposed_outcome,
    'last_contact_at_utc',NEW.last_contact_at_utc,
    'next_action',NEW.next_action,
    'next_action_due_at_utc',NEW.next_action_due_at_utc,
    'notes',NEW.notes,
    'source_seen_updated_at_utc',NEW.source_seen_updated_at_utc,
    'created_at_utc',NEW.created_at_utc,
    'updated_at_utc',NEW.updated_at_utc,
    'version',NEW.version
  )
 WHERE response_id=NEW.meeting_id AND qbo_type='Meeting';
END;

DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_ops_stage_update;
CREATE TRIGGER trg_qbo_twotable_shadow_ops_stage_update
AFTER UPDATE ON chuck_meeting_ops_stage
BEGIN
 UPDATE qbo_activity SET ops_stage_json=json_object(
    'meeting_id',NEW.meeting_id,
    'source_system',NEW.source_system,
    'ops_owner_member_id',NEW.ops_owner_member_id,
    'workflow_status',NEW.workflow_status,
    'confirmation_status',NEW.confirmation_status,
    'outcome_review_status',NEW.outcome_review_status,
    'proposed_outcome',NEW.proposed_outcome,
    'last_contact_at_utc',NEW.last_contact_at_utc,
    'next_action',NEW.next_action,
    'next_action_due_at_utc',NEW.next_action_due_at_utc,
    'notes',NEW.notes,
    'source_seen_updated_at_utc',NEW.source_seen_updated_at_utc,
    'created_at_utc',NEW.created_at_utc,
    'updated_at_utc',NEW.updated_at_utc,
    'version',NEW.version
  )
 WHERE response_id=NEW.meeting_id AND qbo_type='Meeting';
END;

DROP TRIGGER IF EXISTS trg_qbo_twotable_shadow_pm_insert;
CREATE TRIGGER trg_qbo_twotable_shadow_pm_insert
AFTER INSERT ON meeting_outcome_ledger
BEGIN
 UPDATE qbo_activity SET journey_events_json=COALESCE((SELECT json_group_array(json(payload)) FROM
 (SELECT payload FROM (SELECT e.happened_at AS at,'intake:'||e.event_id AS event_key,
 json_object('origin','qbo_intake_events','data',json_object('event_id',e.event_id,'submission_id',e.submission_id,'event_type',e.event_type,'actor_member_id',e.actor_member_id,'happened_at',e.happened_at,'details_json',e.details_json)) AS payload
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_activity.response_id
 UNION ALL SELECT o.happened_at_utc AS at,'ops:'||o.event_id AS event_key,
 json_object('origin','chuck_meeting_ops_events','data',json_object('event_id',o.event_id,'meeting_id',o.meeting_id,'source_system',o.source_system,'event_type',o.event_type,'event_status',o.event_status,'actor_member_id',o.actor_member_id,'source_name',o.source_name,'source_event_id',o.source_event_id,'related_task_id',o.related_task_id,'old_value_json',o.old_value_json,'new_value_json',o.new_value_json,'previous_meeting_date_ct',o.previous_meeting_date_ct,'new_meeting_date_ct',o.new_meeting_date_ct,'happened_at_utc',o.happened_at_utc,'idempotency_key',o.idempotency_key,'notes',o.notes)) AS payload
 FROM chuck_meeting_ops_events o WHERE o.meeting_id=qbo_activity.response_id
 UNION ALL SELECT p.recorded_at_utc AS at,'pm:'||p.event_id AS event_key,
 json_object('origin','meeting_outcome_ledger','data',json_object('event_id',p.event_id,'response_id',p.response_id,'source_system',p.source_system,'attempt_key',p.attempt_key,'source_event_id',p.source_event_id,'event_kind',p.event_kind,'prospect_showed',p.prospect_showed,'client_showed',p.client_showed,'verdict',p.verdict,'ops_rating',p.ops_rating,'notes',p.notes,'recorded_by_member_id',p.recorded_by_member_id,'recorded_at_utc',p.recorded_at_utc,'previous_event_id',p.previous_event_id,'meeting_date_snapshot',p.meeting_date_snapshot,'meeting_time_snapshot',p.meeting_time_snapshot,'time_zone_snapshot',p.time_zone_snapshot,'evidence_ref',p.evidence_ref)) AS payload
 FROM meeting_outcome_ledger p WHERE p.response_id=qbo_activity.response_id) ORDER BY at,event_key)),'[]') WHERE response_id=NEW.response_id AND qbo_type='Meeting';
END;
