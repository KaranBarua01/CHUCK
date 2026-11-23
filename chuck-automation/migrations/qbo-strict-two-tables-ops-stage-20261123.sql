-- Generic Meeting OPS staging is a JSON property of the Meeting Journey.
-- Its operator state, proposed changes and next action remain distinct from
-- the authoritative QBO master. No extra task or event table is created.
ALTER TABLE qbo_activity ADD COLUMN ops_stage_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(ops_stage_json));

-- Preserve all existing stage state against its Meeting journey.
UPDATE qbo_activity SET ops_stage_json=(
 SELECT json_object('meeting_id',s.meeting_id,'source_system',s.source_system,'ops_owner_member_id',s.ops_owner_member_id,'workflow_status',s.workflow_status,'confirmation_status',s.confirmation_status,'outcome_review_status',s.outcome_review_status,'proposed_outcome',s.proposed_outcome,'last_contact_at_utc',s.last_contact_at_utc,'next_action',s.next_action,'next_action_due_at_utc',s.next_action_due_at_utc,'notes',s.notes,'source_seen_updated_at_utc',s.source_seen_updated_at_utc,'created_at_utc',s.created_at_utc,'updated_at_utc',s.updated_at_utc,'version',s.version) FROM chuck_meeting_ops_stage s
 WHERE s.meeting_id=qbo_activity.response_id
) WHERE EXISTS(SELECT 1 FROM chuck_meeting_ops_stage s
 WHERE s.meeting_id=qbo_activity.response_id);
