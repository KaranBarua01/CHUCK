-- Pre-strict synchronizer: keep the canonical Meeting Journey OPS snapshot
-- coherent with legacy chuck_meeting_ops_stage writes until strict activation.
-- Independent of old intake tables. No external API, permissions, or QFR
-- source record is modified. The original OPS stage remains authoritative
-- while CHUCK_QBO_STRICT_TWO_TABLES_ENABLED is OFF.
-- REMOVE BOTH TRIGGERS during verified strict cutover, before any legacy
-- business table retirement (see paired rollback/retirement SQL).
CREATE TRIGGER IF NOT EXISTS trg_qbo_twotable_shadow_ops_stage_insert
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

CREATE TRIGGER IF NOT EXISTS trg_qbo_twotable_shadow_ops_stage_update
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
